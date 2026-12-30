// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import { CustomerOrderDiscount } from "../dataloader/discount-by-order-items-loader";
import {
  table_customer_order_detail,
  table_discount,
  table_discount_log,
} from "../generated/tables";
import { Formatter } from "../lib/formatter";
import { generateId } from "../lib/generate-id";
import { computeVariantDiscount } from "../lib/variant-discount";
import {
  OrderDiscountRules,
  allocateDiscount,
  computeOrderLevelDiscount,
  resolveVariantUnitCapByLine,
  variantMaxQtyFromRules,
} from "../lib/order-discount-rules";
import {
  PromotionOrderLine,
  PromotionSetDefinition,
  applyPromotionSets,
  isPromotionDiscountId,
  promotionDiscountId,
  PROMOTION_DISCOUNT_PREFIX,
} from "../lib/promotion-set";
import { UserInfo } from "../lib/server-functions/get-auth-from-token";
import type { Db } from "../db/db";
import { HttpError } from "../lib/server-functions/customer-scope";
import { PromotionSetService } from "./promotion-set";
import {
  getOrderDetail,
  recalculateCustomerOrder,
  updateOrderDetail,
  updateOrderTotalAmount,
} from "./order";
import { applyModifierToOrderItem } from "./order-modifier";

/** Sentinel `discount_log.discount_id` for the auto order-level discount. */
export const ORDER_LEVEL_DISCOUNT_ID = "order";
const ORDER_LEVEL_DISCOUNT_TITLE = "Order discount";

export class OrderDiscountService {
  constructor(protected tx: Db) {}

  async addPromotion({
    itemId,
    discountId,
    user,
  }: {
    orderId: string;
    itemId: string;
    discountId: string;
    user: UserInfo;
  }): Promise<{
    totalDiscount: number;
    orderItemAmount: number;
    discountLog: CustomerOrderDiscount[];
  }> {
    return await this.tx.tx(async (trx) => {
      const now = Formatter.getNowDateTime();
      const orderItem = await getOrderDetail(itemId, trx);
      if (!orderItem) {
        throw new Error("Order item not found");
      }

      /* calculate total discount amount of order item */
      // get existing discount
      const existingDiscounts: table_discount_log[] =
        await getDiscountLogByOrderDetailId(orderItem.order_detail_id!, trx);

      if (existingDiscounts.find((d) => d.discount_id === discountId)) {
        throw new Error("Discount already applied to this item");
      }

      const discountInfo = await trx.row<table_discount>("discount", { discount_id: discountId });

      if (!discountInfo) {
        throw new Error("Discount not found");
      }

      await addDiscountLog(
        {
          id: generateId(),
          order_detail_id: itemId,
          discount_id: discountInfo.discount_id,
          created_at: now,
          value: discountInfo.value.toString(),
          discount_title: discountInfo.title || "",
          discount_type: discountInfo.discount_type,
          is_manual_discount: 0,
          created_by: user.id,
        },
        trx,
      );

      // recalculate total discount and amount
      const { totalDiscount, orderItemAmount, discountLog } =
        await recalculateCustomerOrder(orderItem, trx);

      return {
        totalDiscount,
        orderItemAmount,
        discountLog,
      };
    });
  }

  async removePromotion({
    itemId,
    discountId,
  }: {
    orderId: string;
    itemId: string;
    discountId: string;
  }): Promise<{
    totalDiscount: number;
    orderItemAmount: number;
    discountLog: CustomerOrderDiscount[];
  }> {
    return await this.tx.tx(async (trx) => {
      const orderItem = await getOrderDetail(itemId, trx);
      if (!orderItem) {
        throw new Error("Order item not found");
      }

      // get existing discount
      const existingDiscounts: table_discount_log[] =
        await getDiscountLogByOrderDetailId(orderItem.order_detail_id!, trx);

      const discountIndex = existingDiscounts.findIndex(
        (d) => d.discount_id === discountId,
      );
      if (discountIndex === -1) {
        throw new Error("Discount not found in this item");
      }

      // remove discount log
      await removeDiscountLog(discountId, orderItem.order_detail_id!, trx);

      // recalculate total discount and amount
      const { totalDiscount, orderItemAmount, discountLog } =
        await recalculateCustomerOrder(orderItem, trx);

      return { totalDiscount, orderItemAmount, discountLog };
    });
  }

  async updateManualDiscount(
    items: {
      orderId: string;
      itemId: string;
      amount: number;
      user: UserInfo;
      discountType: "PERCENTAGE" | "AMOUNT";
    }[],
  ) {
    return await this.tx.tx(async (trx) => {
      const now = Formatter.getNowDateTime();
      const results: {
        itemId: string;
        totalDiscount: number;
        orderItemAmount: number;
        discountLog: CustomerOrderDiscount[];
      }[] = [];

      for (const item of items) {
        const { itemId, amount, user, discountType } = item;

        const orderItem = await getOrderDetail(itemId, trx);
        if (!orderItem) {
          throw new Error(`Order item not found: ${itemId}`);
        }

        const manualDiscount = await getManualDiscountLog(
          orderItem.order_detail_id!,
          trx,
        );

        const subtotalAmount = Number(orderItem.price) * Number(orderItem.qty);
        if (!Number.isFinite(amount) || amount < 0 || (discountType === "PERCENTAGE" ? amount > 100 : amount > subtotalAmount + 0.005)) {
          throw new HttpError(400, "The discount must be between 0 and the item's total");
        }

        const subtotalCents = Math.round(subtotalAmount * 100);
        const discountAmount =
          discountType === "PERCENTAGE"
            ? Math.floor((subtotalCents * amount) / 100) / 100
            : Math.floor(subtotalAmount * amount) / 100;

        if (!manualDiscount && amount > 0) {
          // add manual discount
          await addDiscountLog(
            {
              order_detail_id: itemId,
              discount_id: "manual",
              discount_amount:
                discountType === "AMOUNT"
                  ? String(amount)
                  : String(discountAmount),
              is_manual_discount: 1,
              created_at: now,
              created_by: user.id,
              discount_title: "Manual Discount",
              discount_type: discountType,
              id: generateId(),
              value: String(amount), // original value
            },
            trx,
          );
        } else if (manualDiscount) {
          if (amount > 0) {
            await updateDiscountLog(
              manualDiscount!.id!,
              itemId,
              {
                discount_amount:
                  discountType === "AMOUNT"
                    ? String(amount)
                    : String(discountAmount),
                created_at: now,
                created_by: user.id,
                discount_type: discountType,
                value: String(amount),
              },
              trx,
            );
          } else {
            await removeDiscountLog(manualDiscount!.discount_id!, itemId, trx);
          }
        }

        // recalculate total discount and amount
        const { totalDiscount, orderItemAmount, discountLog } =
          await recalculateCustomerOrder(orderItem, trx);

        results.push({
          itemId,
          totalDiscount,
          orderItemAmount,
          discountLog,
        });
      }

      return results;
    });
  }
}

export function mapDiscountLog(
  discountLog: table_discount_log,
): CustomerOrderDiscount {
  return {
    id: discountLog.id,
    discountId: discountLog.discount_id!,
    orderDetailId: discountLog.order_detail_id!,
    amount: Number(discountLog.discount_amount || 0),
    name: discountLog.discount_title || "",
    discountType: discountLog.discount_type || undefined,
    value: Number(discountLog.value || 0),
    createdAt: discountLog.created_at || undefined,
    isManualDiscount: discountLog.is_manual_discount === 1,
  };
}

export async function getDiscountLogByOrderDetailId(
  orderDetailId: string,
  trx: Db,
): Promise<table_discount_log[]> {
  return await trx.rows<table_discount_log>("discount_log", { order_detail_id: orderDetailId }, { orderBy: [{ created_at: "asc" }] });
}

async function addDiscountLog(input: table_discount_log, trx: Db) {
  await trx.insert("discount_log", input);
}

async function removeDiscountLog(
  discountId: string,
  orderDetailId: string,
  trx: Db,
) {
  await trx.del("discount_log", { AND: [{ discount_id: discountId }, { order_detail_id: orderDetailId }] });
}

async function getManualDiscountLog(
  orderDetailId: string,
  trx: Db,
): Promise<table_discount_log | undefined> {
  return await trx.row<table_discount_log>("discount_log", { AND: [{ order_detail_id: orderDetailId }, { is_manual_discount: 1 }] });
}

async function updateDiscountLog(
  discountId: string,
  orderDetailId: string,
  updateData: Partial<table_discount_log>,
  trx: Db,
) {
  await trx.update("discount_log", { AND: [{ id: discountId }, { order_detail_id: orderDetailId }] }, updateData);
}

export async function applyDiscountToOrderItem(
  orderItem: table_customer_order_detail,
  knex: Db,
  rules?: OrderDiscountRules,
  /**
   * Pre-resolved unit cap for this line's variant menu discount, from
   * `resolveVariantUnitCapByLine` (needed for `countBy: "PRODUCT" | "CATEGORY"`,
   * where the cap depends on sibling lines). `undefined` = caller has no
   * cross-line context, fall back to the flat rule cap; `0` = discount nothing;
   * `> 0` = discount that many units.
   */
  variantUnitCap?: number,
) {
  // order item amount
  let orderItemAmount = Number(orderItem.total_amount || 0);

  // total discount amount
  let totalDiscount = Number(orderItem.discount_amount || 0);

  // get existing discounts
  const existingDiscounts = await getDiscountLogByOrderDetailId(
    orderItem.order_detail_id,
    knex,
  );

  // Apply order: promotion sets first (they price whole units, e.g. "2 beers
  // free"), then auto/product discounts (variant menu discount, applied
  // promotions), then the manual cart discount on top of the already-reduced
  // price, then the auto order-level slice last. This keeps a manual "% off"
  // stacking on the discounted price and matches the client cart math
  // (RestaurantaAction.calculateItemTotals).
  existingDiscounts.sort((a, b) => {
    const rank = (d: table_discount_log) =>
      isPromotionDiscountId(d.discount_id)
        ? -1
        : d.discount_id === ORDER_LEVEL_DISCOUNT_ID
          ? 2
          : d.is_manual_discount === 1
            ? 1
            : 0;
    return rank(a) - rank(b);
  });

  // Unit cap for the per-line variant menu discount. Prefer the pre-resolved
  // per-line cap (it accounts for the `countBy` scope across sibling lines);
  // otherwise fall back to the flat rule cap.
  const variantMaxQty =
    variantUnitCap !== undefined
      ? variantUnitCap
      : rules
        ? variantMaxQtyFromRules(rules)
        : undefined;

  await knex.tx(async (trx) => {
    for (const discount of existingDiscounts) {
      // Auto order-level threshold discount. Owned entirely by
      // recalculateOrderLevelDiscount, which rebuilds each line from gross and
      // then writes the allocated slice onto discount_amount / total_amount.
      // Skip it here so this per-line pass always yields the line net *before*
      // the order-level slice.
      if (discount.discount_id === ORDER_LEVEL_DISCOUNT_ID) {
        continue;
      }

      // Promotion-set slice. Its amount depends on sibling lines, so it is
      // resolved across the whole order by syncPromotionSetLogs; trust the
      // stored amount here.
      if (isPromotionDiscountId(discount.discount_id)) {
        const discountValue = Math.min(
          Number(discount.discount_amount || 0),
          orderItemAmount,
        );
        totalDiscount += discountValue;
        orderItemAmount -= discountValue;
        continue;
      }

      // Auto-applied product-variant menu discount. Recomputed from the variant
      // config on every recalc so it stays correct across qty changes, and is
      // per-unit (unlike the generic promotion AMOUNT branch which is per-line).
      // computeVariantDiscount caps the discounted units at the configured
      // max-qty-per-line, so units beyond that on the line pay full price.
      if (discount.discount_id === "variant") {
        // A pre-resolved cap of 0 means this line's share of the `countBy`
        // budget is used up — charge every unit full price.
        const variantDiscount =
          variantUnitCap === 0
            ? null
            : computeVariantDiscount(
                Number(orderItem.price || 0),
                discount.discount_type,
                Number(discount.value || 0),
                Number(orderItem.qty || 0),
                variantMaxQty,
              );
        const discountValue = Math.min(
          variantDiscount?.lineDiscountAmount ?? 0,
          orderItemAmount,
        );
        totalDiscount += discountValue;
        orderItemAmount -= discountValue;
        await updateDiscountLog(
          discount.id!,
          discount.order_detail_id!,
          { discount_amount: String(discountValue) },
          trx,
        );
        continue;
      }

      if (discount.is_manual_discount === 1) {
        if (discount.discount_type === "AMOUNT") {
          totalDiscount += Number(discount.discount_amount || "0");
          orderItemAmount -= Number(discount.discount_amount || "0");
        } else {
          const orderItemAmountCents = Math.round(orderItemAmount * 100);
          const discountValue =
            Math.floor(
              (orderItemAmountCents * Number(discount.value || "0")) / 100,
            ) / 100;
          totalDiscount += discountValue;
          orderItemAmount -= discountValue;
          // for percentage, we need to update discount.discount_amount
          await updateDiscountLog(
            discount.discount_id!,
            discount.order_detail_id!,
            {
              discount_amount: String(discountValue),
            },
            trx,
          );
        }
      } else {
        if (discount.discount_type === "PERCENTAGE") {
          const orderItemAmountCents = Math.round(orderItemAmount * 100);
          const discountValue =
            Math.floor(
              (orderItemAmountCents * Number(discount.value || "0")) / 100,
            ) / 100;
          totalDiscount += discountValue;
          orderItemAmount -= discountValue;
          await updateDiscountLog(
            discount.discount_id!,
            discount.order_detail_id!,
            {
              discount_amount: String(discountValue),
            },
            trx,
          );
        } else {
          totalDiscount += Number(discount.value || "0");
          orderItemAmount -= Number(discount.value || "0");
        }
      }
    }
  });

  if (orderItemAmount < 0) orderItemAmount = 0;
  orderItem.discount_amount = totalDiscount.toString();
  orderItem.total_amount = orderItemAmount.toString();
}

/**
 * Re-evaluate the whole-order threshold discount (rules 1 & 2 of
 * ORDER_DISCOUNT_RULES) for one order and persist it as a per-line
 * `discount_log` slice (`discount_id = "order"`), proportional to each line's
 * value. When both threshold rules qualify the larger discount wins (see
 * computeOrderLevelDiscount); the discount never stacks.
 *
 * Idempotent: it rebuilds every line from gross on each call, so it converges
 * no matter how stale the existing "order" rows are. Runs after every per-line
 * recalc, inside the same transaction.
 */
export async function recalculateOrderLevelDiscount(
  orderId: string,
  trx: Db,
  rules: OrderDiscountRules,
  createdBy: string | null,
  /** The order's warehouse; looked up when omitted. */
  warehouseId?: string | null,
): Promise<void> {
  const lines = await trx.rows<table_customer_order_detail>("customer_order_detail", { order_id: orderId });
  if (lines.length === 0) return;

  if (warehouseId === undefined) {
    const order = await trx.row("customer_order", { order_id: orderId }, { select: ["warehouse_id"] });
    warehouseId = (order?.warehouse_id as string | null) ?? null;
  }
  const promotions = await new PromotionSetService(trx).getActive(
    warehouseId ?? null,
  );

  const existingOrderLogs = await trx.rows<table_discount_log>("discount_log", { AND: [{ order_detail_id: { in: [...lines.map((l) => l.order_detail_id!)] } }, { discount_id: ORDER_LEVEL_DISCOUNT_ID }] });
  const existingByLine = new Map(
    existingOrderLogs.map((l) => [l.order_detail_id!, l] as const),
  );

  // Per-line unit cap for the variant menu discount. For countBy PRODUCT /
  // CATEGORY the `value` budget is shared across sibling lines, so it has to be
  // resolved here where every line is visible, consumed oldest-first.
  const variantLogLines = new Set(
    (
      await trx.rows<table_discount_log>("discount_log", { AND: [{ order_detail_id: { in: [...lines.map((l) => l.order_detail_id!)] } }, { discount_id: "variant" }] }, { select: ["order_detail_id"] })
    ).map((r) => r.order_detail_id!),
  );

  const orderedLines = [...lines].sort(
    (a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
      String(a.order_detail_id).localeCompare(String(b.order_detail_id)),
  );

  let productByVariant = new Map<string, string>();
  const categoryByProduct = new Map<string, string>();
  const needsCategory =
    rules.maxQtyPerLine.countBy === "CATEGORY" ||
    promotions.some((p) => p.items.some((i) => i.matchType === "CATEGORY"));
  if (rules.maxQtyPerLine.countBy !== "VARIANT" || promotions.length > 0) {
    const variantIds = [
      ...new Set(
        orderedLines.map((l) => l.variant_id).filter((v): v is string => !!v),
      ),
    ];
    if (variantIds.length > 0) {
      const pv = await trx.rows<{ id: string; product_id: string }>("product_variant", { id: { in: [...variantIds] } }, { select: ["id","product_id"] });
      productByVariant = new Map(pv.map((r) => [r.id, r.product_id]));
      const productIds = [
        ...new Set(
          pv.map((r) => r.product_id).filter((v): v is string => !!v),
        ),
      ];
      if (productIds.length > 0 && needsCategory) {
        const pc = await trx.rows<{ product_id: string; category_id: string }>("product_categories", { product_id: { in: [...productIds] } }, { select: ["product_id","category_id"] });
        for (const r of pc) {
          if (!categoryByProduct.has(r.product_id)) {
            categoryByProduct.set(r.product_id, r.category_id);
          }
        }
      }
    }
  }

  const unitCapByLine = resolveVariantUnitCapByLine(
    rules,
    orderedLines.map((l) => {
      const productId = l.variant_id
        ? (productByVariant.get(l.variant_id) ?? null)
        : null;
      return {
        orderDetailId: l.order_detail_id!,
        qty: Number(l.qty || 0),
        hasVariantDiscount: variantLogLines.has(l.order_detail_id!),
        productId,
        categoryId: productId
          ? (categoryByProduct.get(productId) ?? null)
          : null,
      };
    }),
  );

  // Promotion sets look at the whole order, so resolve them here, before the
  // per-line rebuild below picks the stored slices up.
  await syncPromotionSetLogs(
    lines.map((l) => {
      const productId = l.variant_id
        ? (productByVariant.get(l.variant_id) ?? null)
        : null;
      return {
        orderDetailId: l.order_detail_id!,
        variantId: l.variant_id,
        productId,
        categoryId: productId
          ? (categoryByProduct.get(productId) ?? null)
          : null,
        unitPrice: Number(l.price || 0),
        qty: Number(l.qty || 0),
        orderedAt: Formatter.toDbDateTime(l.created_at),
      };
    }),
    promotions,
    trx,
    createdBy,
  );

  // Rebuild each line from gross (modifiers + line discounts, but NOT the
  // order-level slice — applyDiscountToOrderItem skips it) so we get a clean
  // "net before order discount" and the line-discount total for every line,
  // regardless of how other discount types store their amounts.
  const netBeforeOrder: number[] = [];
  const lineDiscountOnly: number[] = [];
  let totalQty = 0;
  for (const line of lines) {
    line.total_amount = String(
      Number(line.price || 0) * Number(line.qty || 0),
    );
    line.discount_amount = "0";
    line.modifer_amount = "0";
    await applyModifierToOrderItem(line, trx);
    await applyDiscountToOrderItem(
      line,
      trx,
      rules,
      unitCapByLine.get(line.order_detail_id!),
    );
    netBeforeOrder.push(Math.max(0, Number(line.total_amount || 0)));
    lineDiscountOnly.push(Number(line.discount_amount || 0));
    totalQty += Number(line.qty || 0);
  }

  const subtotal = netBeforeOrder.reduce((a, b) => a + b, 0);
  const orderDiscount = computeOrderLevelDiscount({ subtotal, totalQty, rules });
  const shares =
    orderDiscount && orderDiscount.amount > 0
      ? allocateDiscount(orderDiscount.amount, netBeforeOrder)
      : lines.map(() => 0);

  const now = Formatter.getNowDateTime();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const share = shares[i] ?? 0;
    const existing = existingByLine.get(line.order_detail_id!);

    if (share > 0 && orderDiscount) {
      const row = {
        discount_amount: String(share),
        discount_title: ORDER_LEVEL_DISCOUNT_TITLE,
        discount_type: orderDiscount.discountType,
        value: String(orderDiscount.value),
        is_manual_discount: 0,
      };
      if (existing) {
        await trx.update("discount_log", { id: existing.id }, row);
      } else {
        await trx.insert("discount_log", {
          ...row,
          id: generateId(),
          order_detail_id: line.order_detail_id!,
          discount_id: ORDER_LEVEL_DISCOUNT_ID,
          created_at: now,
          created_by: createdBy,
        });
      }
    } else if (existing) {
      await trx.del("discount_log", { id: existing.id });
    }

    await updateOrderDetail(
      line.order_detail_id!,
      {
        discount_amount: String(lineDiscountOnly[i] + share),
        total_amount: String(Math.max(0, netBeforeOrder[i] - share)),
        modifer_amount: line.modifer_amount,
      },
      trx,
    );
  }

  await updateOrderTotalAmount(orderId, trx);
}

/**
 * Re-evaluate every active promotion set against the order and persist the
 * result as per-line `discount_log` rows (`discount_id = "promo:<setId>"`,
 * AMOUNT type, `value` = `discount_amount` = money off the line). Idempotent:
 * rows that no longer apply are removed.
 */
async function syncPromotionSetLogs(
  lines: PromotionOrderLine[],
  promotions: PromotionSetDefinition[],
  trx: Db,
  createdBy: string | null,
): Promise<void> {
  const existing: table_discount_log[] = await trx
    .table<table_discount_log>("discount_log")
    .whereIn(
      "order_detail_id",
      lines.map((l) => l.orderDetailId),
    )
    .where("discount_id", "like", `${PROMOTION_DISCOUNT_PREFIX}%`);
  if (promotions.length === 0 && existing.length === 0) return;

  const now = Formatter.getNowDateTime();
  const { lines: results } = applyPromotionSets(promotions, lines, now);

  const keyOf = (discountId: string, orderDetailId: string) =>
    `${discountId}|${orderDetailId}`;
  const existingByKey = new Map(
    existing.map((e) => [keyOf(e.discount_id!, e.order_detail_id!), e] as const),
  );
  const keep = new Set<string>();

  for (const r of results) {
    const discountId = promotionDiscountId(r.promotionId);
    const key = keyOf(discountId, r.orderDetailId);
    keep.add(key);
    const row = {
      discount_amount: String(r.amount),
      discount_title: r.title,
      discount_type: "AMOUNT" as const,
      value: String(r.amount),
      is_manual_discount: 0,
    };
    const found = existingByKey.get(key);
    if (!found) {
      await trx.insert("discount_log", {
        ...row,
        id: generateId(),
        order_detail_id: r.orderDetailId,
        discount_id: discountId,
        created_at: now,
        created_by: createdBy,
      });
    } else if (
      Number(found.discount_amount || 0) !== r.amount ||
      found.discount_title !== r.title
    ) {
      await trx.update("discount_log", { id: found.id }, row);
    }
  }

  const stale = existing.filter(
    (e) => !keep.has(keyOf(e.discount_id!, e.order_detail_id!)),
  );
  if (stale.length > 0) {
    await trx.del("discount_log", { id: { in: [...stale.map((e) => e.id)] } });
  }
}
