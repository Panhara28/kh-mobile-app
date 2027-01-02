/**
 * kh-pos web's "Funbeerking" receipt (kh-pos-v2/apps/web/src/components/gui/pos/print/template-funbeerking.tsx), the
 * same layout, text and sums, built as HTML for the network printer.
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
const h = (extra: Record<string, string | number> = {}) => style({ height: '1.5rem', ...extra });

export function templateFunbeerkingReceiptHtml(order: TemplateOrder, ctx: TemplateContext, invoiceReceiptValue?: string): string {
  const fmt = (n: number | string) => formatIn(n, ctx.currencyCode);
  const currency = currencySymbol(ctx.currencyCode);
  const exchangeRate = Number(setting(ctx, 'EXCHANGE_RATE') ?? '4100');
  const raw = invoiceReceiptValue ?? setting(ctx, 'INVOICE_RECEIPT');
  const invoiceReceipt = invoiceFields(raw);
  const rtb = setting(ctx, 'RTB');
  const servedType = order.orderInfo.servedType === 'food_delivery' ? 'Delivery' : order.orderInfo.servedType === 'take_away' ? 'Take Away' : '';
  const customer = order.orderInfo.customerLoader?.customerName;
  const customerCount = order.orderInfo.customer || 1;
  const isPaid = order.payments.length > 0;
  const isTable = !!order.orderInfo.tableNumber;
  const paymentAmount = (p: TemplateOrder['payments'][number]) =>
    p.currency === 'KHR' && currency === '$' ? Number(p.amount) / Number(p.exchangeRate) : Number(p.amountUsd);
  const receive = order.payments.reduce((a, p) => a + paymentAmount(p), 0) || 0;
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
  const change = Math.max(0, Math.round((receive <= 0 ? 0 : receive - totalAfterDiscount) * 100) / 100);
  let displayTotalDiscountAmount: string | null = null;
  if (invoiceReceipt[8] === 'amount') displayTotalDiscountAmount = fmt(Number(totalDiscount));
  else if (invoiceReceipt[8] === 'percentage') displayTotalDiscountAmount = Math.ceil(Number(((Number(totalDiscount) / total) * 100).toFixed(1))) + '%';
  const other = (n: number) => (currency === '$' ? formatCurrencyKH(n * exchangeRate) : `$${(Number(n) / exchangeRate).toFixed(2)}`);
  const logo = invoiceReceipt[2];
  const title = invoiceReceipt[1];
  const padding = invoiceReceipt[3] ? invoiceReceipt[3].split(' ').join('mm ') + 'mm' : 0;
  const cell0 = { borderTopWidth: 0, borderBottomWidth: 0 };
  const cashier = isPaid ? order.payments[0]?.createdBy?.fullname : ctx.userFullname || '';
  const white = { WebkitPrintColorAdjust: 'exact', colorAdjust: 'exact' };

  // the branch name under the title, unless it says the same (e.g. both "Kompot Restaurant")
  const sameName = (x: string, y: string) => x.trim().replace(/\s+/g, ' ').toLowerCase() === y.trim().replace(/\s+/g, ' ').toLowerCase();
  const header =
    `<div style="${style({ display: 'flex', justifyContent: logo ? 'space-between' : 'center', alignItems: 'center', flexDirection: 'column' })}">` +
    (logo ? `<img src="${esc(logo)}" alt="" style="${style({ width: 65, objectFit: 'contain', aspectRatio: '1/1', marginBottom: '-5%', marginTop: '-5%' })}"/>` : '') +
    `<div style="${style({ textWrap: 'nowrap' })}">` +
    (title
      ? `<div style="${style({ width: '100%', position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'center', fontWeight: 'bold' })}">` +
        `<div style="${style({ fontSize: '10pt', textWrap: 'wrap', textAlign: 'center' })}">${esc(title)}</div>` +
        (ctx.warehouseName && !sameName(ctx.warehouseName, title) ? `<div style="${style({ fontSize: '10pt', textWrap: 'wrap', textAlign: 'center' })}">${esc(ctx.warehouseName)}</div>` : '') +
        `</div>`
      : '') +
    (rtb
      ? `<div style="${style(centerRow)}"><div style="${style({ fontSize: '8pt', textWrap: 'wrap', textAlign: 'center', flexDirection: 'row', display: 'flex', gap: 2, alignItems: 'center', fontWeight: 'bold' })}">` +
        `<div>អ ត ប</div> <div style="margin-inline:3px">:</div> <div>${esc(rtb)}</div></div></div>`
      : '') +
    (ctx.warehouseAddress
      ? `<div style="${style({ ...centerRow, marginTop: 4 })}"><div style="${style({ fontSize: '9pt', textWrap: 'wrap', textAlign: 'center' })}">${esc(ctx.warehouseAddress)}</div></div>`
      : '') +
    (ctx.warehousePhone
      ? `<div style="${style(centerRow)}"><div style="${style({ fontSize: '9pt', textWrap: 'wrap', textAlign: 'center' })}">Tel: ${esc(ctx.warehousePhone.split('/').join(' / '))}</div></div>`
      : '') +
    `</div></div><br/>`;

  const info = (label: string, value: string, valueStyle = '') =>
    `<div class="display"><div style="min-width:110px">${esc(label)}</div><div>:</div><div${valueStyle ? ` style="${valueStyle}"` : ''}>${esc(value)}</div></div>`;
  const invoiceNo = order.orderInfo.invoiceNo != null ? order.orderInfo.invoiceNo.toString().substring(8).padStart(5, '0') : '';
  const infoBlock =
    `<div style="font-size:9pt">` +
    (order.orderInfo.tableName ? info('Table', `${order.orderInfo.tableName}${order.orderInfo.tagNo ? ` (Tag ${order.orderInfo.tagNo})` : ''}`) : '') +
    info('Invoice No', `POS${invoiceNo}`) +
    info('Time In', moment(order.orderInfo.createdAt ?? new Date()).format('DD/MM/YYYY HH:mm:ss')) +
    info('Time Out', order.orderInfo.paidAt ? moment(order.orderInfo.paidAt).format('DD/MM/YYYY HH:mm:ss') : '—') +
    info('Cashier', cashierWithPrinter(cashier, ctx.printerName)) +
    info(`Customer (${customerCount})`, `${customer ? customer : ''} ${servedType ? `(${servedType.replaceAll('_', ' ')})` : ''}`, style({ textTransform: 'capitalize' })) +
    `</div>`;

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
      const qtyCell = booking
        ? Object.values(booking)
            .map(
              (res) =>
                `<div style="${style({ display: 'flex', flexDirection: 'row', gap: '0.5rem', alignItems: 'center', justifyContent: 'flex-start', width: 100 })}">` +
                `<div style="${style({ textTransform: 'capitalize', textWrap: 'wrap' })}">${esc(res.hall.name)}: ${esc(res.seats.join(' | '))}</div></div>`,
            )
            .join('')
        : String(qty);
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
        `<tr class="border_x"><td style="text-align:start"><div style="${style({ whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'anywhere', ...nameClamp(invoiceReceipt) })}">` +
        `${promoLayout.inGroup.has(x.orderDetailId) ? '· ' : ''}${esc(dishTitle(x.title))}</div></td>` +
        `<td style="${style({ textAlign: booking ? 'right' : 'center', ...cell0 })}">${qtyCell}</td>` +
        `<td style="${style({ textAlign: 'left', ...cell0 })}">${esc(fmt(Number(x.price)))}</td>` +
        `<td style="${style({ textAlign: 'left', ...cell0 })}">${esc(discount)}</td>` +
        `<td style="${style({ textAlign: 'right', ...cell0 })}">${esc(fmt(Number(itemTotal) - Number(x.discountAmount || 0)))}</td></tr>` +
        mods +
        (end ? promotionFooterHtml(end, fmt) : '')
      );
    })
    .join('');

  const right = style({ textAlign: 'right', border: 'none', padding: 0 });
  // the labels (Sub Total, Discount, Received Total...) on the left of the paper
  const label = style({ textAlign: 'left', padding: '0 0 0 2px' });
  const subTotal =
    invoiceReceipt[7] === 'amount'
      ? `<tr class="border_t"><td colspan="2" style="${label}"><div class="display-sub">` +
        `<div style="${h({ fontWeight: 'bold' })}">Sub Total</div>` +
        `<div style="${h()}">Discount ${displayTotalDiscountAmount ? `(${esc(displayTotalDiscountAmount)})` : ''}</div></div></td>` +
        `<td colspan="2" style="${right}"><div class="display-sub"><div style="${h()}">${esc(totalKHR || '')}</div>` +
        `<div style="${h()}">${esc(totalDiscount === 0 ? fmt(0) : other(totalDiscount || 0))}</div></div></td>` +
        `<td style="${right}"><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">${esc(fmt(Number(total)))}</div>` +
        `<div style="${h()}">${esc(totalDiscount === 0 ? fmt(0) : fmt(Number(totalDiscount.toFixed(2))))}</div></div></td></tr>`
      : '';
  const whiteCell = style({ textAlign: 'right', border: 'none', padding: 0, color: '#ffffff' });
  const grandTotal =
    `<tr class="border_dot_t grand-total" style="${style({ backgroundColor: '#000000', color: '#ffffff', ...white })}">` +
    `<td colspan="2" style="${style({ textAlign: 'right', padding: 0, color: '#ffffff' })}"><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">Grand Total</div></div></td>` +
    `<td colspan="2" style="${whiteCell}"><div class="display-sub"><div style="${style({ marginLeft: '20%', height: '1.5rem', fontWeight: 'bold' })}">${esc(totalAfterDiscount ? other(totalAfterDiscount) : '')}</div></div></td>` +
    `<td style="${whiteCell}"><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">${esc(fmt(Number(totalAfterDiscount)))}</div></div></td></tr>`;
  const received = isPaid
    ? `<tr class="border_dot_t"><td colspan="2" style="${label}"><div class="display_sub">` +
      `<div style="${h()}">Received Total</div><div style="${h()}">Discount Total</div>` +
      order.payments.map((p) => `<div style="${h({ textWrap: 'nowrap', whiteSpace: 'nowrap' })}">(${esc(p.paymentMethod)})</div>`).join('') +
      `<div style="${h()}">Change</div></div></td>` +
      `<td colspan="2" style="${right}"><div class="display_sub"><div style="${h()}">${esc(other(receive))}</div><div style="${h()}">${esc(other(totalDiscount || 0))}</div>` +
      order.payments.map((p) => `<div style="${h()}">${esc(other(paymentAmount(p)))}</div>`).join('') +
      `<div style="${h()}">${esc(other(change))}</div></div></td>` +
      `<td style="${right}"><div class="display_sub"><div style="${h()}">${esc(fmt(Number(receive)))}</div><div style="${h()}">${esc(totalDiscount ? fmt(Number(totalDiscount)) : fmt(0))}</div>` +
      order.payments.map((p) => `<div style="${h()}">${esc(fmt(paymentAmount(p)))}</div>`).join('') +
      `<div style="${h()}">${esc(fmt(Number(change)))}</div></div></td></tr>`
    : `<tr class="border_dot_t"><td colspan="4" style="${style({ textAlign: 'center', padding: 0 })}"><div class="display_sub" style="${h({ fontWeight: 'bold' })}">Not Paid</div></td></tr>`;

  const th = (text: string, extra: Record<string, string | number>) => `<th style="${style({ color: '#FFFFFF', ...extra })}">${text}</th>`;
  const table =
    `<div style="margin-top:4px"><table class="print_table" style="table-layout:fixed"><thead>` +
    `<tr class="border_header" style="${style({ background: '#000000', ...white, color: '#FFFFFF' })}">` +
    th('Item', { width: '42%' }) + th('Qty', { textAlign: 'right', width: '12%' }) + th('Price', { textAlign: 'left', width: '16%' }) +
    th('Dis', { textAlign: 'center', width: '14%' }) + th('Amount', { textAlign: 'right', width: '16%' }) +
    `</tr></thead><tbody>${rows}${subTotal}${discountRowsHtml(discountSources, fmt)}${grandTotal}${received}</tbody></table></div>`;

  const footer =
    `<div style="${style({ display: 'flex', flexDirection: 'column', gap: 5 })}">` +
    `<div style="margin-top:5px"><div style="${style({ fontWeight: 'bold', border: 'dotted 1px #666', textAlign: 'center', width: '100%', fontSize: 12 })}">` +
    `Payment Method: ${esc(isPaid ? order.payments.map((p) => p.paymentMethod).join(', ') : 'Not Paid')}</div></div>` +
    `<div style="${style({ width: '100%', textAlign: 'center', fontSize: 12, fontStyle: 'italic' })}">Thanks, Please come again!</div>` +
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
