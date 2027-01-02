/**
 * kh-pos web's "Default" receipt (kh-pos-v2/apps/web/src/components/gui/pos/print/default-print.tsx), the same layout,
 * text and sums, built as HTML for the network printer.
 */
import { dishTitle } from '../menu';
import moment from 'moment-timezone';

import {
  cashierWithPrinter,
  currencySymbol,
  discountRowsHtml,
  esc,
  invoiceFields,
  formatCurrencyKH,
  formatForDisplay as formatIn,
  layoutReceiptPromotions,
  modifierName,
  nameClamp,
  promotionFooterHtml,
  promotionHeaderHtml,
  setting,
  style,
  summarizeReceiptDiscounts,
  type TemplateContext,
  type TemplateOrder,
} from './shared';

const centerRow = { width: '100%', position: 'relative', display: 'flex', flexDirection: 'row', justifyContent: 'center' };

export function defaultReceiptHtml(order: TemplateOrder, ctx: TemplateContext, invoiceReceiptValue?: string): string {
  const fmt = (n: number | string) => formatIn(n, ctx.currencyCode);
  const currency = currencySymbol(ctx.currencyCode);
  const exchangeRate = Number(setting(ctx, 'EXCHANGE_RATE') ?? '4100');
  const isTable = !!order.orderInfo.tableNumber;
  const promoLayout = layoutReceiptPromotions(order.orderDetail);

  const total = Number(
    order.orderDetail.reduce((a, b) => {
      if (isTable) {
        const qty = b.status?.reduce((q, s) => q + Number(s.qty), 0) || 0;
        return a + Number(b.price) * qty + Number(b.modiferAmount);
      }
      return a + Number(b.price) * Number(b.qty);
    }, 0) || 0,
  );
  const totalKHR = currency === '$' ? formatCurrencyKH(total * exchangeRate) : `$${(total / exchangeRate).toFixed(2)}`;
  const totalDiscount = order.orderDetail.reduce((sum, item) => sum + Number(item.discountAmount || 0), 0);
  const totalAfterDiscount = total - (totalDiscount || 0);
  const discountSources = summarizeReceiptDiscounts(order.orderDetail, totalDiscount || 0, total);
  const isPaid = order.payments.length > 0;
  const paymentAmount = (p: TemplateOrder['payments'][number]) =>
    p.currency === 'KHR' && currency === '$' ? Number(p.amount) / Number(p.exchangeRate) : Number(p.amountUsd);
  const receive = order.payments.reduce((a, p) => a + paymentAmount(p), 0) || 0;
  const change = Math.max(0, Math.round((receive <= 0 ? 0 : receive - totalAfterDiscount) * 100) / 100);
  const invoiceReceiptRaw = invoiceReceiptValue ?? setting(ctx, 'INVOICE_RECEIPT');
  const invoiceReceipt = invoiceFields(invoiceReceiptRaw);
  const servedType =
    order.orderInfo.servedType === 'food_delivery' ? 'Delivery' : order.orderInfo.servedType === 'take_away' ? 'Take Away' : 'Dine In';
  const customer = order.orderInfo.customerLoader?.customerName || 'Walk In';
  const displayTotalDiscount =
    invoiceReceipt[7] === 'amount' ? fmt(Number(totalAfterDiscount)) : ((Number(totalDiscount) / total) * 100).toFixed(2) + '%';
  let displayTotalDiscountAmount: string | null = null;
  const customerCount = order.orderInfo.customer || 1;
  const rtb = setting(ctx, 'RTB');
  if (invoiceReceipt[8] === 'amount') displayTotalDiscountAmount = fmt(Number(totalDiscount));
  else if (invoiceReceipt[8] === 'percentage') displayTotalDiscountAmount = ((Number(totalDiscount) / total) * 100).toFixed(2) + '%';
  const other = (n: number) => (currency === '$' ? formatCurrencyKH(n * exchangeRate) : `$${(Number(n) / exchangeRate).toFixed(2)}`);
  const logo = invoiceReceipt[2];
  const title = invoiceReceipt[1];
  const padding = invoiceReceipt[3] ? invoiceReceipt[3].split(' ').join('mm ') + 'mm' : 0;
  const cell0 = { borderTopWidth: 0, borderBottomWidth: 0 };
  const invoiceNo = order.orderInfo.invoiceNo != null ? order.orderInfo.invoiceNo.toString().substring(8) : '';
  const cashier = isPaid ? order.payments[0]?.createdBy?.fullname : ctx.userFullname || '';

  const header =
    `<div style="${style({ display: 'flex', justifyContent: logo ? 'space-between' : 'center', alignItems: 'center' })}">` +
    (logo ? `<img src="${esc(logo)}" alt="" style="${style({ width: 75, objectFit: 'cover', aspectRatio: '1/1' })}"/>` : '') +
    `<div class="receipt-head" style="${style({ textWrap: 'nowrap' })}">` +
    (title ? `<div style="${style(centerRow)}"><div style="${style({ fontSize: '12pt', textWrap: 'wrap', textAlign: 'center' })}">${esc(title)}</div></div>` : '') +
    (rtb
      ? `<div style="${style(centerRow)}"><div style="${style({ fontSize: '9pt', textWrap: 'wrap', textAlign: 'center' })}">អ ត ប : ${esc(rtb)}</div></div>` +
        (ctx.warehouseAddress
          ? `<div style="${style(centerRow)}"><div style="${style({ fontSize: '9pt', textWrap: 'wrap', textAlign: 'center' })}">${esc(ctx.warehouseAddress)}</div></div>`
          : '')
      : '') +
    `<div style="${style({ ...centerRow, justifyContent: 'right' })}"><div>` +
    `<div style="${style({ fontSize: '12pt', textAlign: 'right' })}">វិក្កយបត្រ</div>` +
    `<div style="${style({ fontSize: '14pt', textAlign: 'right' })}">Invoice</div>` +
    `</div></div></div></div><br/>`;

  const info = (label: string, value: string, valueStyle = '') =>
    `<div class="display"><div>${esc(label)}</div><div>:</div><div${valueStyle ? ` style="${valueStyle}"` : ''}>${esc(value)}</div></div>`;
  const infoBlock =
    '<div class="receipt-info">' +
    (order.orderInfo.tableName ? info('Table', `${order.orderInfo.tableName}${order.orderInfo.tagNo ? ` (Tag ${order.orderInfo.tagNo})` : ''}`) : '') +
    info('Invoice No', `#${invoiceNo}`) +
    info('Cashier', cashierWithPrinter(cashier, ctx.printerName)) +
    info('Date Time', order.orderInfo.paidAt ? moment(order.orderInfo.paidAt).format('MMM DD YYYY HH:mm') : '—') +
    (order.orderInfo.createdBy ? info('Order By', order.orderInfo.createdBy.fullname ?? '') : '') +
    info(`Customer (${customerCount})`, `${customer} (${servedType.replaceAll('_', ' ')})`, style({ textTransform: 'capitalize' })) +
    '</div>';

  const rows = promoLayout.lines
    .map((x) => {
      const qty = Number(isTable ? x.status?.reduce((a, b) => a + Number(b.qty), 0) : x.qty);
      const itemTotal = isTable ? Number(x.price) * qty : x.totalAmount;
      const booking =
        x.reservation && x.reservation.length > 0
          ? x.reservation.reduce<Record<string, { hall: { name?: string | null }; seats: string[] }>>((acc, b) => {
              if (!b.seat || !b.seat.hall) return acc;
              const key = b.seat.hall.id;
              if (!acc[key]) acc[key] = { hall: b.seat.hall, seats: [] };
              acc[key].seats.push(`${b.seat.row.toUpperCase()}${b.seat.column}`);
              return acc;
            }, {})
          : null;
      let discount = fmt(x.discountAmount || 0);
      if (invoiceReceipt[7] === 'percentage') discount = Math.round((Number(x.discountAmount) / Number(itemTotal)) * 100) + '%';
      const seats = booking
        ? Object.values(booking)
            .map(
              (res) =>
                `<div style="${style({ display: 'flex', flexDirection: 'row', gap: '0.5rem', alignItems: 'center', justifyContent: 'flex-start', width: 100, fontSize: 10 })}">` +
                `<div style="${style({ textTransform: 'capitalize', textWrap: 'wrap' })}">${esc(res.hall.name)}: ${esc(res.seats.join(' | '))}</div></div>`,
            )
            .join('')
        : '';
      const start = promoLayout.groupStartingAt.get(x.orderDetailId);
      const end = promoLayout.groupEndingAt.get(x.orderDetailId);
      const mods = (x.orderModifiers ?? [])
        .map(
          (mod) =>
            `<tr class="border_x"><td style="${style({ textAlign: 'start', width: '65px' })}">` +
            `<div style="${style({ whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'anywhere', paddingLeft: 10, ...nameClamp(invoiceReceipt) })}">${esc(mod.notes ? mod.notes : modifierName(x, mod.modifierItemId))}</div></td>` +
            `<td></td><td style="${style({ textAlign: 'left', ...cell0 })}">${Number(mod.price) > 0 ? `+${esc(fmt(Number(mod.price) * Number(x.qty)))}` : ''}</td></tr>`,
        )
        .join('');
      return (
        (start ? promotionHeaderHtml(start) : '') +
        // the name on its own line across the paper, its figures on the line under it (a narrow Item column
        // wrapped the names a word a line)
        `<tr class="border_x item-name"><td colspan="5" style="${style({ textAlign: 'start', paddingBottom: 0 })}"><div style="${style({ whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'anywhere', ...nameClamp(invoiceReceipt) })}">` +
        `${promoLayout.inGroup.has(x.orderDetailId) ? '· ' : ''}${esc(`${dishTitle(x.title)} `)}${seats}</div></td></tr>` +
        `<tr class="border_x item-figures"><td></td>` +
        `<td style="${style({ textAlign: booking ? 'right' : 'center', ...cell0 })}">${booking ? Object.values(booking).reduce((a, r) => a + r.seats.length, 0) : qty}</td>` +
        `<td style="${style({ textAlign: 'left', ...cell0 })}">${esc(fmt(Number(x.price)))}</td>` +
        `<td style="${style({ textAlign: 'left', ...cell0 })}">${esc(discount)}</td>` +
        `<td style="${style({ textAlign: 'right', ...cell0 })}">${esc(fmt(Number(itemTotal) - Number(x.discountAmount || 0)))}</td>` +
        `</tr>` +
        mods +
        (end ? promotionFooterHtml(end, fmt) : '')
      );
    })
    .join('');

  // One line per amount (label | other currency | store currency), so each row's figures sit on the same line.
  // (The web stacks them inside three cells; on the printer a wrapped figure put them out of line.)
  const cellStyle = (align: string, bold: boolean) =>
    style({ textAlign: align, border: 'none', padding: '1px 0', whiteSpace: 'nowrap', fontWeight: bold ? 'bold' : undefined });
  const sumRow = (label: string, otherAmount: string, amount: string, { bold = false, line = '' } = {}) =>
    `<tr${line ? ` class="${line}"` : ''}>` +
    `<td colspan="2" style="${cellStyle('left', bold)}">${esc(label)}</td>` +
    `<td colspan="2" style="${cellStyle('right', bold)}">${esc(otherAmount)}</td>` +
    `<td style="${cellStyle('right', bold)}">${esc(amount)}</td></tr>`;
  const subTotal =
    invoiceReceipt[7] === 'amount'
      ? sumRow('Sub Total', totalKHR || '', fmt(Number(total)), { bold: true, line: 'border_t' }) +
        sumRow(
          `Discount ${displayTotalDiscountAmount ? `(${displayTotalDiscountAmount})` : ''}`,
          totalDiscount ? other(totalDiscount || 0) : displayTotalDiscount,
          displayTotalDiscount,
        )
      : '';
  const grandTotal = sumRow('Grand Total', totalAfterDiscount ? other(totalAfterDiscount) : '', fmt(Number(totalAfterDiscount)), { bold: true, line: 'border_dot_t' });
  // a bill printed before payment ends at the Grand Total
  const received = isPaid
    ? sumRow('Received Total', other(receive), fmt(Number(receive)), { bold: true, line: 'border_dot_t' }) +
      order.payments.map((p) => sumRow(`(${p.paymentMethod ?? ''})`, other(paymentAmount(p)), fmt(paymentAmount(p)))).join('') +
      sumRow('Change', other(change), fmt(Number(change)))
    : '';

  const table =
    `<div><table class="print_table"><thead><tr class="border_header">` +
    `<th>Item</th><th style="text-align:right">Qty</th><th style="text-align:left">Price</th><th style="text-align:center">Dis</th><th style="text-align:right">Amount</th>` +
    `</tr></thead><tbody>${rows}${subTotal}${discountRowsHtml(discountSources, fmt)}${grandTotal}${received}</tbody></table></div>`;

  const footer =
    `<div style="${style({ display: 'flex', flexDirection: 'column', gap: 5 })}">` +
    `<div style="${style({ width: '100%', textAlign: 'center', fontSize: 12, fontStyle: 'italic' })}">Thanks, Please come again!</div>` +
    `<div style="${style({ marginTop: 5 })}"><div style="${style({ fontWeight: 'bold', border: 'dotted 1px #666', textAlign: 'center', width: '100%', fontSize: 12 })}">` +
    `Payment Method: ${esc(isPaid ? order.payments.map((p) => p.paymentMethod).join(', ') : 'Not Paid')}</div></div>` +
    ((order.orderInfo.printCount || 0) > 1
      ? `<div><div style="${style({ fontWeight: 'bold', textAlign: 'center', width: '100%', fontSize: 12 })}">Re-Print Invoice</div></div>`
      : '') +
    `</div>`;

  return (
    `<div class="noto-sans-khmer" style="${style({ width: '100%', boxSizing: 'border-box', position: 'relative', overflow: 'hidden', padding })}">` +
    header +
    infoBlock +
    table +
    footer +
    `</div>`
  );
}
