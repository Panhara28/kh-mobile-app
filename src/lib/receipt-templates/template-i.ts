/**
 * kh-pos web's "Template I" receipt (kh-pos-v2/apps/web/src/components/gui/pos/print/template-i-print.tsx), the same
 * layout, text and sums, built as HTML for the network printer. Like the web, it prints dollars and riel.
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

const row = { width: '100%', position: 'relative', display: 'flex', flexDirection: 'row' };
const h = (extra: Record<string, string | number> = {}) => style({ height: '1.5rem', ...extra });
const usd = (n: number) => `$${n.toFixed(2)}`;

export function templateIReceiptHtml(order: TemplateOrder, ctx: TemplateContext, invoiceReceiptValue?: string): string {
  const exchangeRate = Number(setting(ctx, 'EXCHANGE_RATE') ?? '4100');
  const isTable = !!order.orderInfo.tableNumber;
  const promoLayout = layoutReceiptPromotions(order.orderDetail);
  const total = Number(
    order.orderDetail.reduce((a, b) => {
      if (isTable) {
        const qty = b.status?.reduce((q, s) => q + Number(s.qty), 0) || 0;
        return a + (Number(b.modiferAmount) + Number(b.price)) * qty;
      }
      return a + Number(b.price) * Number(b.qty);
    }, 0) || 0,
  );
  const totalDiscount = order.orderDetail.reduce((sum, item) => sum + Number(item.discountAmount || 0), 0);
  const totalAfterDiscount = total - (totalDiscount || 0);
  const discountSources = summarizeReceiptDiscounts(order.orderDetail, totalDiscount || 0, total);
  const receive = order.payments.reduce((a, b) => a + Number(b.amountUsd), 0) || 0;
  const change = Math.max(0, Math.round((receive <= 0 ? 0 : receive - totalAfterDiscount) * 100) / 100);
  const raw = invoiceReceiptValue ?? setting(ctx, 'INVOICE_RECEIPT');
  const invoiceReceipt = invoiceFields(raw);
  const logo = invoiceReceipt[2];
  const title = invoiceReceipt[1];
  const padding = invoiceReceipt[3] ? invoiceReceipt[3].split(' ').join('mm ') + 'mm' : 0;
  const cell0 = { borderTopWidth: 0, borderBottomWidth: 0 };
  const seller = order.payments.length > 0 ? order.payments[0]?.createdBy?.fullname : ctx.userFullname || '';

  const header =
    `<div style="${style({ display: 'flex', justifyContent: logo ? 'space-between' : 'center', alignItems: 'center' })}">` +
    (logo
      ? `<div style="${style({ ...row, justifyContent: 'left' })}"><img src="${esc(logo)}" alt="" style="${style({ width: 75, objectFit: 'cover', aspectRatio: '1/1' })}"/></div>`
      : '') +
    `<div style="${style({ textWrap: 'nowrap' })}">` +
    (title ? `<div style="${style({ ...row, justifyContent: 'center' })}"><div style="font-size:12pt">${esc(title)}</div></div>` : '') +
    `<div style="${style({ ...row, justifyContent: 'center' })}"><div><div style="font-size:12pt">វិក្កយបត្រ</div><div style="font-size:14pt">Invoice</div></div></div>` +
    `</div></div><br/>`;

  const invoiceNo = order.orderInfo.invoiceNo != null ? order.orderInfo.invoiceNo.toString().replace(moment().format('YYYYMMDD'), '') : '';
  const info =
    `<div style="font-size:12px"><div><div class="display" style="${style({ justifyContent: 'space-between', flexWrap: 'nowrap' })}">` +
    (order.orderInfo.tableName
      ? `<div>តុលេខ: <b>${esc(order.orderInfo.tableName)}</b>${order.orderInfo.tagNo ? esc(` (Tag ${order.orderInfo.tagNo})`) : ''}</div>`
      : '') +
    `<div>អតិថិជន: <b>General</b></div>` +
    `<div style="width:100px">អ្នកលក់: <b>${esc(cashierWithPrinter(seller, ctx.printerName))}</b></div>` +
    (order.orderInfo.createdBy ? `<div style="width:100px;text-align:right">បញ្ជាទិញ: <b>${esc(order.orderInfo.createdBy.fullname || '')}</b></div>` : '') +
    `</div></div><div><div class="display" style="${style({ justifyContent: 'space-between', flexWrap: 'nowrap' })}">` +
    `<div>វិក្កយបត្រ: ${esc(invoiceNo)}</div>` +
    // The web formats this with "HH:MM:SS" (MM = month); kept as it prints there.
    `<div style="width:110px">${esc(order.orderInfo.paidAt ? moment(order.orderInfo.paidAt).format('YYYY-MM-DD HH:MM:SS') : moment(new Date()).format('MMM DD YYYY HH:MM'))}</div>` +
    `</div></div></div>`;

  const th = (km: string, en: string, align?: string) => `<th${align ? ` style="text-align:${align}"` : ''}><div><div>${km}</div><div>${en}</div></div></th>`;
  const head =
    `<thead><tr class="border_header" style="background-color:gray;opacity:0.8">` +
    th('លរ', 'No') + th('ទំនិញ', 'Description') + th('ចំនួន', 'QTY', 'right') + th('តម្លៃ', 'Price', 'left') + th('សរុប', 'Amt', 'right') +
    `</tr></thead>`;

  const rows = promoLayout.lines
    .map((x, i) => {
      const qty = Number(isTable ? x.status?.reduce((a, b) => a + Number(b.qty), 0) : x.qty);
      const priceAfterModifier = Number(x.modiferAmount) + Number(x.price);
      const itemTotal = isTable ? priceAfterModifier * qty : x.totalAmount;
      const start = promoLayout.groupStartingAt.get(x.orderDetailId);
      const end = promoLayout.groupEndingAt.get(x.orderDetailId);
      const mods = (x.orderModifiers ?? [])
        .map(
          (mod) =>
            `<tr class="border_x"><td></td><td style="${style({ textAlign: 'start', textWrap: 'nowrap' })}"><div style="padding-left:10px">${esc(mod.notes ? mod.notes : modifierName(x, mod.modifierItemId))}</div></td>` +
            `<td></td><td style="${style({ textAlign: 'left', ...cell0 })}">${Number(mod.price) > 0 ? `+$${Number(mod.price).toFixed(2)}` : ''}</td></tr>`,
        )
        .join('');
      return (
        (start ? promotionHeaderHtml(start) : '') +
        `<tr class="border_x"><td>${i + 1}</td>` +
        `<td style="${style({ textAlign: 'start', maxWidth: 150 })}"><div style="${style({ whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'anywhere', ...nameClamp(invoiceReceipt) })}">` +
        `${promoLayout.inGroup.has(x.orderDetailId) ? '· ' : ''}${esc(dishTitle(x.title))}</div></td>` +
        `<td style="${style({ textAlign: 'center', ...cell0 })}">${qty}</td>` +
        `<td style="${style({ textAlign: 'left', ...cell0 })}">$${priceAfterModifier.toFixed(2)}</td>` +
        `<td style="${style({ textAlign: 'right', ...cell0 })}">$${Number(itemTotal).toFixed(2)}</td></tr>` +
        mods +
        (end ? promotionFooterHtml(end, usd) : '')
      );
    })
    .join('');

  const none = style({ textAlign: 'right', border: 'none', padding: 0 });
  const grand =
    `<tr class="border_t"><td><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">សរុប</div></div></td>` +
    `<td style="${style({ textAlign: 'right', padding: 0 })}"><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">G.Total</div></div></td>` +
    `<td colspan="2" style="${none}"><div class="display-sub"><div style="${style({ marginLeft: '20%', height: '1.5rem', fontWeight: 'bold' })}">${esc(formatCurrencyKH(totalAfterDiscount * exchangeRate))}</div></div></td>` +
    `<td style="${none}"><div class="display-sub"><div style="${h({ fontWeight: 'bold' })}">$${totalAfterDiscount.toFixed(2)}</div></div></td></tr>`;
  const paid =
    `<tr class="border_dot_t"><td style="padding:0 0 0 4px"><div class="display_sub"><div style="${h()}">ទទួល</div><div style="${h({ textWrap: 'nowrap' })}">លុយអាប់</div></div></td>` +
    `<td style="${style({ textAlign: 'right', padding: 0 })}"><div class="display_sub">${order.payments.map((p) => `<div style="${h()}">${esc(p.paymentMethod)}</div>`).join('')}<div style="${h()}">Change</div></div></td>` +
    `<td colspan="2" style="${none}"><div class="display_sub">${order.payments.map((p) => `<div style="${h()}">${esc(formatCurrencyKH(Number(p.amountUsd) * exchangeRate))}</div>`).join('')}` +
    `<div style="${h()}">${esc(formatCurrencyKH(change * exchangeRate))}</div></div></td>` +
    `<td style="${none}"><div class="display_sub">${order.payments.map((p) => `<div style="${h()}">$${Number(p.amountUsd).toFixed(2)}</div>`).join('')}` +
    `<div style="${h()}">$${change.toFixed(2)}</div></div></td></tr>`;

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
