// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import type { Db } from "../../db/db";
import { HttpError } from "./customer-scope";

export interface CheckoutPayment {
  amount: number;
  paymentMethod: string;
  currency: "USD" | "KHR";
  amountUsd: number;
  exchangeRate: number;
  used: number;
}

/** The app's rate when the store has none set (mobile lib/payment.ts, web payment dialog). */
const DEFAULT_RATE = 4100;

/**
 * Checks the payments of a checkout against the order, the same rules the payment dialogs follow, so an order can't be
 * closed unpaid or paid at a made-up rate by calling the API:
 * - the slot the stock leaves from is in the order's branch;
 * - each payment is 0 or more, with a payment method, and its value in the branch currency (`amountUsd`) is its
 *   amount, converted at the store's exchange rate (or the open shift's) when paid in the other currency;
 * - together they cover the order total. What is used of each (the rest is change) is worked out here, in order, so it
 *   adds up to the order total whatever the request said. Returns the payments with that `used`.
 * `total` is the order's total in the branch currency: its lines' totals.
 */
export async function checkCheckout(db: Db, order: { warehouse_id?: string | null }, slotId: string, payments: CheckoutPayment[], total: number): Promise<CheckoutPayment[]> {
  const branch = order.warehouse_id ?? null;
  if (branch) {
    const slot = await db.first("SELECT 1 AS ok FROM warehouse_slot WHERE id = ? AND warehouse_id = ? LIMIT 1", [slotId, branch]);
    if (!slot) throw new HttpError(400, "This slot is not in the order's branch");
  }

  const settings = await db.query<{ option: string; value: string | null; warehouse: string | null }>(
    "SELECT option, value, warehouse FROM setting WHERE option IN ('CURRENCY', 'EXCHANGE_RATE')",
  );
  const pick = (option: string) =>
    settings.find((s) => s.option === option && s.warehouse === branch)?.value ?? settings.find((s) => s.option === option && !s.warehouse)?.value ?? settings.find((s) => s.option === option)?.value;
  const currency = pick("CURRENCY") === "KHR" ? "KHR" : "USD";
  const rates = new Set<number>();
  for (const s of settings) if (s.option === "EXCHANGE_RATE" && Number(s.value) > 0) rates.add(Number(s.value));
  // the open shift's rate, and the rates of the last 30 days' shifts: a checkout taken offline is checked when it is
  // sent, maybe after the rate was changed
  const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const shifts = await db.query<{ exchange_rate: string | null }>("SELECT exchange_rate FROM shift WHERE status = 'OPEN' OR opened_at >= ?", [since]);
  for (const s of shifts) if (Number(s.exchange_rate) > 0) rates.add(Number(s.exchange_rate));
  if (rates.size === 0 || !settings.some((s) => s.option === "EXCHANGE_RATE" && Number(s.value) > 0)) rates.add(DEFAULT_RATE);

  // compared to the cent in a dollar branch, to the riel in a riel branch (like the payment dialog's "paid in full")
  const unit = currency === "USD" ? 100 : 1;
  const round = (n: number) => Math.round(n * unit) / unit;
  const tol = 0.5 / unit;
  const bad = (why: string) => new HttpError(400, `Payment not accepted: ${why}`);
  let received = 0;
  for (const p of payments) {
    for (const n of [p.amount, p.amountUsd, p.used]) if (!Number.isFinite(n) || n < 0) throw bad("amounts must be 0 or more");
    if (!p.paymentMethod) throw bad("choose a payment method");
    let expected = p.amount;
    if (p.currency !== currency) {
      if (![...rates].some((r) => Math.abs(r - p.exchangeRate) < 1e-6)) throw bad("the exchange rate is not the store's");
      expected = currency === "USD" ? p.amount / p.exchangeRate : p.amount * p.exchangeRate;
    }
    if (Math.abs(p.amountUsd - expected) > tol) throw bad("the converted amount doesn't match");
    received += p.amountUsd;
  }
  if (total > 0 && round(received) < round(total)) throw bad("the payments don't cover the total");
  // to the cent (exact for riel, which has none), so what is used adds up to the total itself
  const toCent = (n: number) => Math.round(n * 100) / 100;
  let left = toCent(Math.max(0, total));
  return payments.map((p) => {
    const use = toCent(Math.min(p.amountUsd, left));
    left = toCent(left - use);
    return { ...p, used: use };
  });
}
