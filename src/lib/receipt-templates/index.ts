/**
 * The printed receipt, from kh-pos web's invoice templates (Settings → Invoice → template). Like the web
 * (direct-print.tsx and receipt-print-bridge.ts): an unknown template prints the Default one, the receipt is printed
 * "receipt count per checkout" times, and each copy is a whole page with printing.css inlined, sized to the paper's
 * printable width.
 */
import { defaultReceiptHtml } from './default';
import { PRINTING_CSS } from './printing-css';
import { esc, setting, type TemplateContext, type TemplateOrder } from './shared';
import { templateChReceiptHtml } from './template-ch';
import { templateFunbeerkingReceiptHtml } from './template-funbeerking';
import { templateIReceiptHtml } from './template-i';

export type { TemplateContext, TemplateOrder } from './shared';

const TEMPLATES = {
  default: defaultReceiptHtml,
  'template-i': templateIReceiptHtml,
  'template-ch': templateChReceiptHtml,
  'template-funbeerking': templateFunbeerkingReceiptHtml,
} as const;

/** receipt-print-bridge.ts SAFE_PRINTABLE_WIDTH_MM */
const SAFE_PRINTABLE_WIDTH_MM: Record<string, number> = { '80mm': 70, '78mm': 68, '76mm': 66, '58mm': 46, '57mm': 45, '44mm': 34 };

/** The receipt body of one copy in the template INVOICE_RECEIPT names. */
export function invoiceBodyHtml(order: TemplateOrder, ctx: TemplateContext): string {
  return TEMPLATES[templateName(ctx)](order, ctx) + qrFooterHtml(ctx);
}

/** The lines printed under the QR code. */
export const QR_CAPTION = 'https://bongit.io';
export const QR_POWERED_BY = 'Powered by BongIT';

/** The shop's QR code (Settings → QR Code), in the middle under the receipt's footer, in every template. */
export function qrFooterHtml(ctx: TemplateContext): string {
  const src = (ctx.qrImage ?? setting(ctx, 'QR_CODE') ?? '').trim();
  if (!src) return '';
  return `<div class="receipt-qr"><img src="${esc(src)}" alt=""/><div class="receipt-qr-caption">${esc(QR_CAPTION)}</div><div class="receipt-qr-powered">${esc(QR_POWERED_BY)}</div></div>`;
}

/** The template INVOICE_RECEIPT names; an unknown one is the Default. */
function templateName(ctx: TemplateContext): keyof typeof TEMPLATES {
  const raw = ctx.settings.find((s) => s.option === 'INVOICE_RECEIPT')?.value ?? '';
  const name = (raw.split(',')[0] ?? '').trim();
  return name in TEMPLATES ? (name as keyof typeof TEMPLATES) : 'default';
}

/**
 * For the thermal printer (black dots, no grey): the web's 9pt, normal weight table is too small and thin for Khmer
 * names and the riel sign once printed, so the table text is larger and bolder.
 */
const THERMAL_CSS =
  'body{font-family:"Noto Sans Khmer","Noto Sans Khmer UI",sans-serif;-webkit-font-smoothing:none}' +
  '.print_table td,.print_table th{font-weight:600}' +
  '.noto-sans-khmer{font-weight:500}' +
  'body > div{padding-bottom:8px!important}' +
  // no side lines on the item rows: at the paper's edge the right one printed as a heavy bar
  '.border_x{border-left-width:0!important;border-right-width:0!important}' +
  '.border_header{border-left-width:0!important;border-right-width:0!important}' +
  // Default: the item name on its own line (larger: Khmer letters are drawn smaller than Latin ones), figures under it
  '.tpl-default .print_table{font-size:10.5pt!important}' +
  '.tpl-default .print_table tr.item-name td{font-size:11.5pt;line-height:1.35;padding-top:5px}' +
  '.tpl-default .print_table tr.item-figures td{padding-top:0}' +
  '.tpl-default .print_table th:first-child{width:22%}' +
  '.tpl-default .receipt-info{font-size:10.5pt;line-height:1.45}' +
  // Funbeerking: its own (smaller) size, and room for riel amounts in its fixed columns
  '.tpl-template-funbeerking .print_table{font-size:8pt!important}' +
  '.tpl-template-funbeerking .print_table td,.tpl-template-funbeerking .print_table th{padding:3px 2px}' +
  '.tpl-template-funbeerking .print_table th:nth-child(1){width:33%!important}' +
  '.tpl-template-funbeerking .print_table th:nth-child(2){width:9%!important;text-align:center!important}' +
  '.tpl-template-funbeerking .print_table th:nth-child(3){width:20%!important}' +
  '.tpl-template-funbeerking .print_table th:nth-child(4){width:17%!important}' +
  '.tpl-template-funbeerking .print_table th:nth-child(5){width:21%!important}' +
  '.tpl-template-funbeerking .print_table td{overflow-wrap:anywhere}' +
  // the Grand Total in the middle of its black bar (its fixed-height lines sat at the top of the bar)
  '.grand-total td{vertical-align:middle!important;padding:5px 2px!important}' +
  '.grand-total .display-sub > div{height:auto!important;margin-left:0!important}' +
  '.grand-total + tr td{padding-top:10px!important}' +
  // and under the line above the Sub Total
  '.tpl-template-funbeerking tr.border_t td{padding-top:8px!important}' +
  // Template I and CH: a little over the web's 9pt
  '.tpl-template-i .print_table,.tpl-template-ch .print_table{font-size:9.5pt!important}' +
  // the shop's name and "Invoice" in the middle of the paper
  '.receipt-head{width:100%;text-align:center}.receipt-head > div{justify-content:center!important;text-align:center}' +
  '.receipt-head div{text-align:center!important}' +
  // the QR code: centred, about a third of the paper wide, with the web address under it
  '.receipt-qr{width:100%;text-align:center;padding:2px 0 10px}' +
  '.receipt-qr img{display:inline-block;width:96px;height:96px;object-fit:contain;image-rendering:pixelated}' +
  '.receipt-qr-caption{font-size:9pt;font-weight:600;margin-top:2px}' +
  '.receipt-qr-powered{font-size:8pt;margin-top:1px}';

/**
 * The riel sign is drawn much smaller than the digits next to it (it hardly showed on paper): printed larger and bold.
 * It only ever appears in the receipt's text (amounts), never inside a tag.
 */
export const withBigRiel = (html: string) => html.replace(/៛/g, '<span class="riel">៛</span>');
const RIEL_CSS = '.riel{font-size:1.45em;font-weight:700;line-height:1;vertical-align:-0.08em}';

/** One page per copy, ready for POST /api/print. */
export function invoicePages(order: TemplateOrder, ctx: TemplateContext, pageSize = '80mm'): string[] {
  const raw = ctx.settings.find((s) => s.option === 'INVOICE_RECEIPT')?.value ?? '';
  const copies = Math.min(Math.max(Math.floor(Number(raw.split(',')[9]) || 1), 1), 10);
  // The printer's renderer (the phone's, or kh-pos's print-job.ts) already lays the page out at the paper's printable
  // width (280 px = 72mm on 80mm paper): the page fills it, with the same small margin on both sides. (The web's
  // narrower SAFE_PRINTABLE_WIDTH_MM is for Windows drivers; here it left the receipt off to the left.)
  const side = SAFE_PRINTABLE_WIDTH_MM[pageSize] ? 4 : 0;
  const widthOverride = `<style>html,body{margin:0;overflow-x:hidden;box-sizing:border-box}body{padding:0 ${side}px}</style>`;
  const page =
    `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${PRINTING_CSS}</style>${widthOverride}<style>${THERMAL_CSS}${RIEL_CSS}</style></head>` +
    `<body class="noto-sans-khmer tpl-${templateName(ctx)}">${withBigRiel(invoiceBodyHtml(order, ctx))}</body></html>`;
  return Array.from({ length: copies }, () => page);
}
