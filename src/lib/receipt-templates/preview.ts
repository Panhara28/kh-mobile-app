/**
 * The Settings → Invoice preview, drawn on the tablet (no server): the receipt template with kh-pos web's sample
 * order (apps/web/src/app/(public)/invoice/preview/page.tsx), as it prints.
 */
import { invoicePages, type TemplateContext, type TemplateOrder } from './index';

const SAMPLE_USER = { fullname: 'John Doe' };

export function sampleOrder(now = new Date(), currencyCode = 'USD', exchangeRate = 4100): TemplateOrder {
  // the web's sample is in dollars: in a riel store its prices are riel
  const k = currencyCode === 'KHR' ? exchangeRate : 1;
  const m = (usd: number) => String(usd * k);
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const at = now.toISOString();
  return {
    orderInfo: { customerLoader: { customerName: 'Walk In' }, invoiceNo: Number(`${day}00042`), tableName: 'Table 1', createdBy: SAMPLE_USER, servedType: 'dine_in', paidAt: at, createdAt: at, customer: 1 },
    orderDetail: [
      { orderDetailId: 'OD1', modiferAmount: '0', title: 'lorem ipsum dolor sit amet consectetur adipiscing elit 1', qty: 2, price: m(5), discountAmount: '0', totalAmount: m(10) },
      { orderDetailId: 'OD2', modiferAmount: '0', title: 'lorem ipsum dolor sit amet consectetur adipiscing elit 2', qty: 1, price: m(15), discountAmount: m(5), totalAmount: m(15) },
    ],
    payments: [{ paymentId: 'PAYMENT1', paymentMethod: 'Cash', currency: currencyCode === 'KHR' ? 'KHR' : 'USD', amount: m(25), amountUsd: m(25), exchangeRate: String(exchangeRate), createdBy: SAMPLE_USER }],
  };
}

type PreviewContext = Omit<TemplateContext, 'settings'> & { settings: TemplateContext['settings'] };

/** The sample invoice as it prints, for an INVOICE_RECEIPT value (one page per copy). */
export function sampleInvoicePages(invoiceValue: string, ctx: PreviewContext): string[] {
  const settings = ctx.settings.filter((s) => s.option !== 'INVOICE_RECEIPT').concat([{ option: 'INVOICE_RECEIPT', value: invoiceValue }]);
  const rate = Number(ctx.settings.find((s) => s.option === 'EXCHANGE_RATE')?.value) || 4100;
  return invoicePages(sampleOrder(new Date(), ctx.currencyCode, rate), { ...ctx, settings });
}

/** The preview page for an INVOICE_RECEIPT value, on a grey background at the paper's width (280 px = 72mm). */
export function invoicePreviewHtml(invoiceValue: string, ctx: PreviewContext): string {
  const page = sampleInvoicePages(invoiceValue, ctx)[0]!;
  const paper =
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>html{background:#f4f4f5!important;padding:12px 0}body{width:280px!important;margin:0 auto!important;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.15)}</style>';
  return page.replace('</head>', `${paper}</head>`);
}
