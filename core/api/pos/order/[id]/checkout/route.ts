// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import withAuthApi from "../../../../../lib/server-functions/with-auth-api";
import { z } from "zod";
import { ResponseType } from "../../../../../lib/types";
import { OrderService } from "../../../../../classes/order";
import { FullfillService } from "../../../../../classes/fullfill";
import { paymentSchema, PaymentService } from "../../../../../classes/payment";
import { NextResponse } from "../../../../../next-compat/server";
import { Formatter } from "../../../../../lib/formatter";
import { checkCheckout } from "../../../../../lib/server-functions/checkout-check";

const CheckoutDataSchema = z.object({
  payments: z.array(paymentSchema),
  slotId: z.string(),
});

const idSchema = z.object({
  id: z.string(),
});

export type CheckoutDataType = z.infer<typeof CheckoutDataSchema>;

export const POST = withAuthApi<
  { id: string },
  CheckoutDataType,
  ResponseType<string>
>(async ({ db, body, params, userAuth }) => {
  const user = userAuth.admin!;
  const data = CheckoutDataSchema.parse(body);
  const { id } = idSchema.parse(params);

  const orderId = await db.tx(async (trx) => {
    const orderService = new OrderService(trx);

    const { order, items } = await orderService.checkout(id, user);

    // paid in full, at the store's rate, from this branch's stock (rolls the checkout back otherwise)
    const total = Math.round(items.filter((i) => Number(i.qty) > 0).reduce((t, i) => t + Number(i.total_amount || 0), 0) * 100) / 100;
    const payments = await checkCheckout(trx, order, data.slotId, data.payments, total);

    // update reservation status to comfirmed

    for (const item of items) {
      await trx.update("seat_reservation", { AND: [{ order_detail_id: item.order_detail_id }, { reservation_status: "pending" }] }, {
          reservation_status: "confirmed",
          confirmed_at: Formatter.getNowDateTime(),
          confirmed_by: user.id,
        });
    }

    const fulfilmentService = new FullfillService(trx);
    await fulfilmentService.fullfill({
      items: items.map((item) => {
        return {
          orderItemId: item.order_detail_id,
          qty: item.qty,
          slotId: data.slotId,
        };
      }),
      createdBy: user,
    });

    const paymentService = new PaymentService(trx, userAuth.admin);

    for (const payment of payments) {
      await paymentService.createPayment({
        orderId: order.order_id,
        amount: payment.amount,
        paymentMethod: payment.paymentMethod,
        currency: payment.currency,
        createdBy: user.id,
        exchangeRate: payment.exchangeRate,
        amountUsd: payment.amountUsd,
        used: payment.used,
      });
    }
    // the paid invoice printing now is the first one: bills printed before payment ("Print bill") don't make it a
    // "Re-Print Invoice"; printing it again afterwards does (POST .../print counts it)
    await trx.update("customer_order", { order_id: order.order_id }, { print_time: 1 });
    return order.order_id;
  });

  return NextResponse.json(
    {
      success: true,
      result: orderId,
    },
    { status: 200 },
  );
});
