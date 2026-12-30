// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import { HttpError } from "../lib/server-functions/customer-scope";
import { TransferInput } from "../api/inventory/transfer/route";
import {
  table_backlog_orders,
  table_inventory,
  table_inventory_transactions,
  table_product,
  table_product_lot,
  table_product_variant,
} from "../generated/tables";
import { Formatter } from "../lib/formatter";
import { generateId } from "../lib/generate-id";
import { UserInfo } from "../lib/server-functions/get-auth-from-token";
import type { Db } from "../db/db";

interface SlotStockoutProps {
  slotId: string;
  variantId: string;
  qty: number;
  createdBy: UserInfo;

  transactionType: table_inventory_transactions["transaction_type"];

  // When there is no stock quantity or when stock is currently busy
  // because of other transaction already acquire all the lock,
  // instead of throwing an error, we fallback to backorder.
  //
  // Backorder helps prevent negative stock quantity, as well as
  // blocking sales from being made.
  fallbackBacklogOrder?: boolean;

  // @TODO: We might need to provide a reference order item,
  // when we specify backorder, so we can bind the transaction
  // refernece back to order once backorder is fulfilled.
  referenceOrderItemId?: string;
  lotId?: string;
}

interface SlotStockinProps {
  variantId: string;
  slotId: string;
  productLot: ProductLot;
  qty: number;
  createdBy: UserInfo;
  transactionType: table_inventory_transactions["transaction_type"];
}

interface SlotStockAjustmentProps {
  variantId: string;
  slotId: string;
  qty: number;
  lotId: string;
  createdBy: UserInfo;
  transactionType: table_inventory_transactions["transaction_type"];
}

interface ProductLot {
  variantId: string;
  lotNumber?: string | null;
  expiredAt?: string;
  manufacturedAt?: string;
  costPerUnit?: number;
}

export class SlotMovementService {
  constructor(protected tx: Db) {}

  private async createProductLot(
    productLot: ProductLot,
    tx: Db,
  ): Promise<table_product_lot> {
    const now = Formatter.getNowDateTime();
    const findQuery = tx.table<table_product_lot>("product_lot").where({
      variant_id: productLot.variantId,
      expiration_date: productLot.expiredAt ?? null,
      manufacturing_date: productLot.manufacturedAt ?? null,
      cost_per_unit: productLot.costPerUnit?.toString() ?? null,
      lot_number: productLot.lotNumber ?? null,
    });

    const existingLot = await findQuery.first();
    if (existingLot) return existingLot;

    const lotId = generateId();
    await tx.insert("product_lot", {
      id: lotId,
      variant_id: productLot.variantId,
      lot_number: productLot.lotNumber,
      expiration_date: productLot.expiredAt,
      manufacturing_date: productLot.manufacturedAt,
      cost_per_unit: productLot.costPerUnit?.toString(),
      created_at: now,
    });
    return {
      id: lotId,
      variant_id: productLot.variantId,
      lot_number: productLot.lotNumber ?? null,
      expiration_date: productLot.expiredAt ?? null,
      manufacturing_date: productLot.manufacturedAt ?? null,
      cost_per_unit: productLot.costPerUnit?.toString() ?? null,
      created_at: now,
    };
  }

  async stockin({
    variantId,
    slotId,
    productLot,
    qty,
    createdBy,
    transactionType,
  }: SlotStockinProps) {
    return await this.tx.tx(async (tx) => {
      const now = Formatter.getNowDateTime();

      const lot = await this.createProductLot(productLot, tx);
      if (!lot) throw new Error("Product lot not found");

      // add to inventory transaction
      const transactionId = generateId();
      await tx.insert("inventory_transactions", {
          id: transactionId,
          transaction_type: transactionType,
          lot_id: lot.id,
          variant_id: variantId,
          slot_id: slotId,
          qty,
          created_by: createdBy.id,
          created_at: now,
          updated_at: now,
        });

      // get existing inventory if any
      const existingInventory: table_inventory = await tx
        .table("inventory")
        .where({
          variant_id: variantId,
          slot_id: slotId,
          lot_id: lot.id,
        })
        .first()
        .forUpdate()
        .noWait();

      if (existingInventory) {
        // update existing inventory
        await tx
          .table<table_inventory>("inventory")
          .where("id", existingInventory.id)
          .increment("qty", qty);
      } else {
        // add to inventory
        await tx.insert("inventory", {
          id: generateId(),
          lot_id: lot.id,
          variant_id: variantId,
          slot_id: slotId,
          qty,
          expired_at: productLot.expiredAt,
        });
      }
      return { transactionId, lotId: lot.id };
    });
  }

  async stockout({
    slotId,
    variantId,
    qty,
    transactionType,
    fallbackBacklogOrder,
    createdBy,
    lotId,
  }: SlotStockoutProps) {
    return await this.tx.tx(async (tx) => {
      const now = Formatter.getNowDateTime();

      // Getting the first expiry stock first and lock to
      // prevents other transaction from access the same stock.

      const stockQuery = tx
        .table("inventory")
        .where({
          variant_id: variantId,
          slot_id: slotId,
        })
        .where("qty", ">", 0)
        .orderBy("expired_at", "asc")
        .forUpdate()
        .skipLocked()
        .select<table_inventory[]>();

      if (lotId !== undefined) {
        stockQuery.where("lot_id", lotId);
      }

      const stockExpiryList = await stockQuery;

      const transactionIdList: string[] = [];

      // Deduct the stock quantity
      let remainingQty = qty;

      for (const stock of stockExpiryList) {
        const stockQty = stock.qty;
        const qtyToDeduct = Math.min(remainingQty, stockQty);

        await tx
          .table<table_inventory>("inventory")
          .where("id", stock.id)
          .decrement("qty", qtyToDeduct);

        const transactionId = generateId();
        transactionIdList.push(transactionId);

        await tx.insert("inventory_transactions", {
            id: transactionId,
            transaction_type: transactionType,
            lot_id: stock.lot_id,
            variant_id: stock.variant_id,
            slot_id: stock.slot_id,
            qty: -qtyToDeduct,
            created_by: createdBy.id,
            created_at: now,
            updated_at: now,
          });

        remainingQty -= qtyToDeduct;
        if (remainingQty === 0) break;
      }

      if (remainingQty > 0) {
        // If there is still remaining quantity and no backorder is specified,
        // we throw an error because we can't fulfill the stock quantity and we
        // don't want to do negative stock quantity.
        if (!fallbackBacklogOrder)
          throw new Error("Stock quantity not enough or busy");
        // get product info to check if it is stock tracked
        const product: table_product = await tx
          .table<table_product_variant>("product_variant")
          .innerJoin("product", "product_variant.product_id", "product.id")
          .where({ "product_variant.id": variantId })
          .select("product.*")
          .first();
        if (product.track_stock === 1) {
          // We will resolve this failed transaction later.
          const backlogId = "back_log::" + generateId();
          await tx.insert("backlog_orders", {
            id: backlogId,
            slot_id: slotId,
            variant_id: variantId,
            qty: remainingQty,
            created_by: createdBy.id,
            created_at: now,
            updated_at: now,
          });
          transactionIdList.push(backlogId);
        }
      }

      return transactionIdList;
    });
  }

  async adjustStock({
    variantId,
    slotId,
    qty,
    lotId,
    createdBy,
    transactionType,
  }: SlotStockAjustmentProps) {
    return await this.tx.tx(async (tx) => {
      const now = Formatter.getNowDateTime();

      // add to inventory transaction
      const transactionId = generateId();
      await tx.insert("inventory_transactions", {
          id: transactionId,
          transaction_type: transactionType,
          lot_id: lotId,
          variant_id: variantId,
          slot_id: slotId,
          qty: qty,
          created_by: createdBy.id,
          created_at: now,
          updated_at: now,
        });

      // get existing inventory if any
      const existingInventory: table_inventory = await tx
        .table<table_inventory>("inventory")
        .where({
          variant_id: variantId,
          slot_id: slotId,
          lot_id: lotId,
        })
        .first()
        .forUpdate()
        .noWait();

      if (existingInventory) {
        // update existing inventory
        await tx
          .table<table_inventory>("inventory")
          .where("id", existingInventory.id)
          .increment("qty", qty);
      } else {
        // add to inventory
        await tx.insert("inventory", {
          id: generateId(),
          lot_id: lotId,
          variant_id: variantId,
          slot_id: slotId,
          qty,
        });
      }
      return transactionId;
    });
  }

  /**
   * Moves stock of a variant from one slot to another, lot by lot (oldest expiry first), keeping each lot (its cost and
   * expiry) at the destination. Refused when the quantity isn't more than 0, the slots are the same or of different
   * branches, or the slot doesn't hold that much: a move is never half done or silently skipped.
   */
  async transfer(input: TransferInput & { createdBy: string }) {
    return await this.tx.tx(async (tx) => {
      const now = Formatter.getNowDateTime();
      const qty = Number(input.qty);
      if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, "The quantity to move must be more than 0");
      if (input.currentSlotId === input.destinationSlotId) throw new HttpError(400, "Choose another slot to move to");
      const [from, to] = await Promise.all([
        tx.row("warehouse_slot", { id: input.currentSlotId }),
        tx.row("warehouse_slot", { id: input.destinationSlotId }),
      ]);
      if (!from || !to) throw new HttpError(400, "Slot not found");
      if (from.warehouse_id !== to.warehouse_id) throw new HttpError(400, "Both slots must be in the same branch");

      const lots: table_inventory[] = await tx
        .table<table_inventory>("inventory")
        .where({ variant_id: input.variantId, slot_id: input.currentSlotId })
        .where("qty", ">", 0)
        .orderBy("expired_at", "asc");
      const available = lots.reduce((a, l) => a + Number(l.qty), 0);
      if (available + 1e-9 < qty) throw new HttpError(400, `Only ${available} in this slot`);

      let left = qty;
      const transactions: table_inventory_transactions[] = [];
      for (const lot of lots) {
        if (left <= 1e-9) break;
        const take = Math.min(Number(lot.qty), left);
        left -= take;
        await tx.table<table_inventory>("inventory").where("id", lot.id).decrement("qty", take);
        const dest: table_inventory | undefined = await tx
          .table<table_inventory>("inventory")
          .where({ variant_id: input.variantId, slot_id: input.destinationSlotId, lot_id: lot.lot_id })
          .first();
        if (dest) await tx.table<table_inventory>("inventory").where("id", dest.id).increment("qty", take);
        else await tx.insert("inventory", { id: generateId(), lot_id: lot.lot_id, variant_id: input.variantId, slot_id: input.destinationSlotId, qty: take, expired_at: lot.expired_at || now });
        transactions.push(
          { id: generateId(), transaction_type: "TRANSFER_OUT", variant_id: input.variantId, slot_id: input.currentSlotId, qty: -take, created_by: input.createdBy, created_at: now, updated_at: now, lot_id: lot.lot_id },
          { id: generateId(), transaction_type: "TRANSFER_IN", variant_id: input.variantId, slot_id: input.destinationSlotId, qty: take, created_by: input.createdBy, created_at: now, updated_at: now, lot_id: lot.lot_id },
        );
      }
      await tx.insert("inventory_transactions", transactions);

      if (input.orderId) {
        await tx.update("customer_order", { order_id: input.orderId }, { transfer_by: input.createdBy, transfer_at: now });
      }
      return true;
    });
  }

  async getTransactionDetail(transactionId: string) {
    const result: table_inventory_transactions | null = await this.tx.row<table_inventory_transactions>("inventory_transactions", { id: transactionId });

    if (!result) return null;

    const productLot: table_product_lot | null = await this.tx.row<table_product_lot>("product_lot", { id: result.lot_id });

    return {
      transaction: result,
      lot: productLot,
    };
  }
}
