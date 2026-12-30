// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import type { Db } from "../../db/db";
import type { UserInfo } from "./get-auth-from-token";

/**
 * Records that belong to a branch, reached by their id in the address: a staff member (other than the owner, who
 * works across branches) may only reach those of their own branch. For an order, item ids in the request
 * (item_id, itemId, orderDetailId, also in a list) must be items of that order, so one order's address can't be used
 * to change another order's items. Returns the refusal, or null. A record that doesn't exist is left to the route.
 */
export async function branchScopeError(db: Db, pathname: string, body: unknown, admin: UserInfo): Promise<string | null> {
  const owner = admin.role?.role === "OWNER";
  const order = pathname.match(/^\/api\/pos\/order\/([^/]+)(?:\/.*)?$/);
  if (order) {
    const orderId = decodeURIComponent(order[1]!);
    const row = await db.first<{ warehouse_id: string | null }>("SELECT warehouse_id FROM customer_order WHERE order_id = ? LIMIT 1", [orderId]);
    if (!row) return null;
    if (!owner && row.warehouse_id && row.warehouse_id !== admin.currentWarehouseId) return "This order is in another branch";
    for (const itemId of itemIdsOf(body)) {
      const item = await db.first("SELECT 1 AS ok FROM customer_order_detail WHERE order_id = ? AND order_detail_id = ? LIMIT 1", [orderId, itemId]);
      if (!item) return "This item doesn't belong to this order";
    }
    return null;
  }
  const table = pathname.match(/^\/api\/table\/([^/]+)$/);
  if (table && !owner && table[1] !== "layout") {
    const row = await db.first<{ warehouse_id: string | null }>("SELECT warehouse_id FROM restaurant_tables WHERE id = ? LIMIT 1", [decodeURIComponent(table[1]!)]);
    if (row?.warehouse_id && row.warehouse_id !== admin.currentWarehouseId) return "This table is in another branch";
  }
  return null;
}

const ITEM_KEYS = ["item_id", "itemId", "orderDetailId"];

function itemIdsOf(body: unknown): string[] {
  const out: string[] = [];
  const take = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    for (const k of ITEM_KEYS) {
      const v = (o as Record<string, unknown>)[k];
      if (typeof v === "string" && v) out.push(v);
    }
  };
  if (Array.isArray(body)) body.forEach(take);
  else take(body);
  return [...new Set(out)];
}
