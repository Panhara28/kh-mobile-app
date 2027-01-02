/**
 * kh-pos web's "Chhoun Hour" receipt (kh-pos-v2/apps/web/src/components/gui/pos/print/template-chhoun-hour.tsx),
 * the same layout, text and sums, built as HTML for the network printer.
 */
import { dishTitle } from '../menu';
import moment from 'moment-timezone';

import {
  cashierWithPrinter,
  discountRowsHtml,
  esc,
  invoiceFields,
  formatCurrencyKH,
  layoutReceiptPromotions,
  nameClamp,
  promotionFooterHtml,
  promotionHeaderHtml,
  setting,
  style,
  summarizeReceiptDiscounts,
  type TemplateContext,
  type TemplateOrder,
} from './shared';

const h = (extra: Record<string, string | number> = {}) => style({ height: '1.5rem', ...extra });
const usd = (n: number) => `$${n.toFixed(2)}`;
const rightLine = { borderRightStyle: 'solid', borderRightWidth: 1, borderRightColor: 'black' };
const riel = (n: number) => formatCurrencyKH(n).replace('៛', '') + ' R';

export function templateChReceiptHtml(order: TemplateOrder, ctx: TemplateContext, invoiceReceiptValue?: string): string {
  const exchangeRate = Number(setting(ctx, 'EXCHANGE_RATE') ?? '4100');
  const promoLayout = layoutReceiptPromotions(order.orderDetail);
  const total = Number(order.orderDetail.reduce((a, b) => a + Number(b.price) * Number(b.qty), 0) || 0);
  const totalDiscount = order.orderDetail.reduce((sum, item) => sum + Number(item.discountAmount || 0), 0);
  const totalAfterDiscount = total - (totalDiscount || 0);
  const discountSources = summarizeReceiptDiscounts(order.orderDetail, totalDiscount || 0, total);
  const raw = invoiceReceiptValue ?? setting(ctx, 'INVOICE_RECEIPT');
  const invoiceReceipt = invoiceFields(raw);
  const padding = invoiceReceipt[3] ? invoiceReceipt[3].split(' ').join('mm ') + 'mm' : 0;
  const cell0 = { borderTopWidth: 0, borderBottomWidth: 0 };
  const seller = order.payments.length > 0 ? order.payments[0]?.createdBy?.fullname : ctx.userFullname || '';
  const invoiceNo = order.orderInfo.invoiceNo != null ? order.orderInfo.invoiceNo.toString().replace(moment().format('YYYYMMDD'), '') : '';

  const header =
    `<div style="${style({ display: 'flex', justifyContent: 'center', alignItems: 'center' })}"><div style="${style({ textWrap: 'nowrap' })}">` +
    `<div style="${style({ width: '100%', position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'center' })}">` +
    `<div><div style="font-size:12pt">វិក្កយបត្រ</div><div style="font-size:14pt">Invoice</div></div></div></div></div>`;

  const info =
    `<div style="font-size:12px"><div><div class="display" style="${style({ justifyContent: 'space-between', flexWrap: 'nowrap' })}">` +
    (order.orderInfo.tableName
      ? `<div>តុលេខ: <b>${esc(order.orderInfo.tableName)}</b>${order.orderInfo.tagNo ? esc(` (Tag ${order.orderInfo.tagNo})`) : ''}</div>`
      : '') +
    `<div>អតិថិជន: <b>General</b></div>` +
    `<div style="width:100px;text-align:right">អ្នកលក់: <b>${esc(cashierWithPrinter(seller, ctx.printerName))}</b></div>` +
    (order.orderInfo.createdBy ? `<div style="width:100px;text-align:right">បញ្ជាទិញ: <b>${esc(order.orderInfo.createdBy.fullname || '')}</b></div>` : '') +
    `</div></div><div><div class="display" style="${style({ justifyContent: 'space-between', flexWrap: 'nowrap' })}">` +
    `<div>វិក្កយបត្រ: ${esc(invoiceNo)}</div>` +
    `<div style="width:110px">${esc(order.orderInfo.paidAt ? moment(order.orderInfo.paidAt).format('YYYY-MM-DD HH:MM:SS') : moment(new Date()).format('MMM DD YYYY HH:MM'))}</div>` +
    `</div></div></div>`;

  const th = (km: string, en: string, extra: Record<string, string | number>) => `<th style="${style(extra)}"><div><div>${km}</div><div>${en}</div></div></th>`;
  const head =
    `<thead><tr class="border_header" style="background-color:gray;opacity:0.8">` +
    th('លរ', 'No', rightLine) + th('ទំនិញ', 'Description', rightLine) + th('ចំនួន', 'QTY', { textAlign: 'right', ...rightLine }) +
    th('តម្លៃ', 'Price', { textAlign: 'left', ...rightLine }) + th('សរុប', 'Amt', { textAlign: 'right' }) +
    `</tr></thead>`;

  const rows = promoLayout.lines
    .map((x, i) => {
      const start = promoLayout.groupStartingAt.get(x.orderDetailId);
      const end = promoLayout.groupEndingAt.get(x.orderDetailId);
      return (
        (start ? promotionHeaderHtml(start) : '') +
        `<tr class="border_x" style="${style({ borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'black' })}">` +
        `<td style="${style({ ...rightLine, textAlign: 'center' })}">${i + 1}</td>` +
        `<td style="${style({ textAlign: 'start', ...rightLine, maxWidth: 150 })}"><div style="${style({ whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'anywhere', ...nameClamp(invoiceReceipt) })}">` +
        `${promoLayout.inGroup.has(x.orderDetailId) ? '· ' : ''}${esc(dishTitle(x.title))}</div></td>` +
        `<td style="${style({ textAlign: 'center', ...cell0, ...rightLine })}">${esc(x.qty)}</td>` +
        `<td style="${style({ textAlign: 'left', ...cell0, ...rightLine })}">$${Number(x.price || 0).toFixed(2)}</td>` +
        `<td style="${style({ textAlign: 'right', ...cell0 })}">$${Number(x.totalAmount || 0).toFixed(2)}</td></tr>` +
        (end ? promotionFooterHtml(end, usd) : '')
      );
    })
    .join('');

  const none = style({ textAlign: 'right', border: 'none', padding: 0 });
  const grand =
    `<tr class="border_t"><td><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">សរុប</div></div></td>` +
    `<td colspan="2" style="${style({ textAlign: 'right', padding: 0 })}"><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">G.Total: $${totalAfterDiscount.toFixed(2)}</div></div></td>` +
    `<td colspan="2" style="${none}"><div class="display-sub"><div style="${style({ marginLeft: '20%', height: '1.5rem', fontWeight: 'bold' })}">${esc(riel(totalAfterDiscount * exchangeRate))}</div></div></td></tr>`;
  const paid =
    `<tr style="${style({ borderStyle: 'solid', borderWidth: '2px 0 0 0', borderColor: 'black' })}">` +
    `<td style="padding:0 0 0 4px"><div class="display_sub"><div style="${h()}">ទទួល</div></div></td>` +
    `<td colspan="2" style="${style({ textAlign: 'right', padding: 0 })}"><div class="display_sub">${order.payments.map((p) => `<div style="${h()}">${esc(p.paymentMethod)}: $${Number(p.amountUsd).toFixed(2)}</div>`).join('')}</div></td>` +
    `<td colspan="2" style="${none}"><div class="display_sub">${order.payments.map((p) => `<div style="${h()}">${esc(riel(Number(p.amountUsd) * exchangeRate))}</div>`).join('')}</div></td></tr>`;

  const footer =
    `<div style="${style({ display: 'flex', flexDirection: 'column', gap: 5 })}"><div style="${style({ width: '100%', textAlign: 'center', fontSize: 12, fontStyle: 'italic', marginTop: 7 })}">អរគុណ​ សូមអញ្ជើញមកម្តងទៀត!</div></div>` +
    ((order.orderInfo.printCount || 0) > 1
      ? `<div><div style="${style({ fontWeight: 'bold', textAlign: 'center', width: '100%', fontSize: 12 })}">Re-Print Invoice</div></div>`
      : '');

  return (
    `<div class="noto-sans-khmer" style="${style({ position: 'relative', width: '100%', boxSizing: 'border-box', padding })}">` +
    header +
    info +
    `<div><table class="print_table">${head}<tbody>${rows}${discountRowsHtml(discountSources, usd)}${grand}${paid}</tbody></table></div>` +
    footer +
    `</div>`
  );
}
