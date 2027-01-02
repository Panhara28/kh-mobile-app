/**
 * The pieces kh-pos web's receipt templates share, copied from kh-pos-v2/apps/web/src (same names, same rules):
 * lib/receipt-discount-breakdown.ts, lib/receipt-promotion-groups.ts, the two row components in
 * components/gui/pos/print/receipt-*-rows.tsx, lib/currency.ts formatCurrency and Formatter.formatCurrencyKH.
 * The templates are React there; here they build the same HTML as text, for the network printer.
 */

/** The order as GET /api/pos/order/:id gives it (the web's Order / OrderDetail / Payment). */
export interface TemplateOrder {
  orderInfo: {
    tableNumber?: string | null;
    tableName?: string | null;
    tagNo?: string | number | null;
    invoiceNo?: string | number | null;
    paidAt?: string | null;
    createdBy?: { fullname?: string | null } | null;
    servedType?: string | null;
    customerLoader?: { customerName?: string | null } | null;
    customer?: number | null;
    printCount?: number | null;
    createdAt?: string | null;
  };
  orderDetail: TemplateLine[];
  payments: TemplatePayment[];
}

export interface TemplateLine {
  orderDetailId: string;
  title?: string | null;
  price: number | string;
  qty: number | string;
  totalAmount?: number | string | null;
  modiferAmount?: number | string | null;
  discountAmount?: number | string | null;
  status?: { qty: number | string }[] | null;
  orderModifiers?: { orderDetailId?: string; modifierItemId: string; notes?: string | null; price?: number | string | null }[] | null;
  productVariant?: { basicProduct?: { modifiers?: { items?: ({ id?: string; name?: string | null } | null)[] }[] } | null } | null;
  reservation?: { seat?: { row: string; column: string | number; hall?: { id: string; name?: string | null } | null } | null }[] | null;
  discounts?: LineDiscount[] | null;
  promotions?: LinePromotion[] | null;
}

export interface TemplatePayment {
  paymentId?: string;
  paymentMethod?: string | null;
  currency?: string | null;
  amount?: number | string | null;
  amountUsd?: number | string | null;
  exchangeRate?: number | string | null;
  createdBy?: { fullname?: string | null } | null;
}

/** What the web's templates read from the signed-in session and the branch settings. */
export interface TemplateContext {
  settings: { option?: string | null; value?: string | null }[];
  /** The store currency code (CURRENCY), USD when unset. */
  currencyCode: string;
  /** The signed-in staff member (the cashier when the payment has none). */
  userFullname?: string | null;
  /** The printer this prints on (Settings → Print Server), shown after the cashier; none for the print dialog. */
  printerName?: string | null;
  warehouseName?: string | null;
  warehouseAddress?: string | null;
  warehousePhone?: string | null;
  /** The QR code picture (Settings → QR Code) as the printer can load it (a data: address); else the setting's. */
  qrImage?: string | null;
}

/** The cashier line: who took the payment and the printer it came out of, "Panhara (Cashier Printer)". */
export function cashierWithPrinter(cashier: string | null | undefined, printerName: string | null | undefined): string {
  const who = (cashier ?? '').trim();
  const printer = (printerName ?? '').trim();
  return who && printer ? `${who} (${printer})` : who || printer;
}

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const setting = (ctx: TemplateContext, option: string) => ctx.settings.find((f) => f.option === option)?.value ?? undefined;

/**
 * INVOICE_RECEIPT as its fields. Trimmed (as kh-pos setup.ts reads it): a new store saves "default, , ,…", and an
 * untrimmed " " logo would print an empty picture box.
 */
export const invoiceFields = (raw: string | undefined) => (raw ? raw.split(',').map((f) => f.trim()) : []);

/** Formatter.formatCurrencyKH */
export function formatCurrencyKH(n: number | undefined): string {
  if (!n) return '៛0';
  return new Intl.NumberFormat('km-KH', { style: 'currency', currency: 'KHR', minimumFractionDigits: 0 }).format(n).replace('KHR', '៛');
}

const CONFIGS: Record<string, { symbol: string; locale: string; position: 'before' | 'after'; decimals: number }> = {
  USD: { symbol: '$', locale: 'en-US', position: 'before', decimals: 2 },
  KHR: { symbol: '៛', locale: 'km-KH', position: 'after', decimals: 0 },
  EUR: { symbol: '€', locale: 'en-EU', position: 'after', decimals: 2 },
  GBP: { symbol: '£', locale: 'en-GB', position: 'before', decimals: 2 },
};

/** use-currency-format.ts formatForDisplay (lib/currency.ts formatCurrency with the symbol, no decimals for KHR). */
export function formatForDisplay(amount: number | string, currencyCode: string): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : amount;
  if (isNaN(num)) return '0';
  const config = CONFIGS[currencyCode] ?? CONFIGS.USD!;
  const decimals = currencyCode === 'KHR' ? 0 : 2;
  const formatted = new Intl.NumberFormat(config.locale, { style: 'decimal', minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(num);
  return config.position === 'before' ? `${config.symbol}${formatted}` : `${formatted}${config.symbol}`;
}

/** The symbol the web keeps as `currency` ("$" for USD). */
export const currencySymbol = (code: string) => (CONFIGS[code] ?? CONFIGS.USD!).symbol;

/** A React style object as the inline style text it renders to. */
export function style(s: Record<string, string | number | undefined>): string {
  const unitless = new Set(['opacity', 'fontWeight', 'flex', 'WebkitLineClamp', 'lineHeight', 'zIndex']);
  return Object.entries(s)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => {
      const prop = k.replace(/^Webkit/, '-webkit-').replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      return `${prop}:${typeof v === 'number' && !unitless.has(k) ? `${v}px` : v}`;
    })
    .join(';');
}

// ---- lib/receipt-discount-breakdown.ts ----------------------------------------------------------------------------

interface LineDiscount {
  discountId: string;
  name?: string | null;
  amount: number | string;
  isManualDiscount?: boolean;
  discountType?: 'PERCENTAGE' | 'AMOUNT' | null;
  value?: number | string | null;
}

export interface ReceiptDiscountSource {
  key: string;
  kind: 'promotion' | 'variant' | 'campaign' | 'manual' | 'order' | 'other';
  label: string;
  amount: number;
  percent: number | null;
}

export function discountSourceLabel(source: ReceiptDiscountSource): string {
  return source.percent !== null ? `${source.label} (${Number(source.percent.toFixed(2))}%)` : source.label;
}

const RANK: Record<ReceiptDiscountSource['kind'], number> = { promotion: 0, variant: 1, campaign: 2, manual: 3, order: 4, other: 5 };
const PROMOTION_DISCOUNT_PREFIX = 'promo:';

function sourceOf(d: LineDiscount): Omit<ReceiptDiscountSource, 'amount' | 'percent'> {
  if (!!d.discountId && d.discountId.startsWith(PROMOTION_DISCOUNT_PREFIX)) return { key: d.discountId, kind: 'promotion', label: `Promotion: ${d.name || 'Set'}` };
  if (d.discountId === 'variant') return { key: 'variant', kind: 'variant', label: 'Menu discount' };
  if (d.discountId === 'manual' || d.isManualDiscount) return { key: 'manual', kind: 'manual', label: 'Manual discount' };
  if (d.discountId === 'order') return { key: 'order', kind: 'order', label: d.name || 'Order discount' };
  return { key: d.discountId, kind: 'campaign', label: d.name || 'Discount' };
}

export function summarizeReceiptDiscounts(lines: { discounts?: LineDiscount[] | null }[] | null | undefined, totalDiscount?: number, subtotal?: number): ReceiptDiscountSource[] {
  const base = Number(subtotal || 0);
  const shareOf = (amount: number) => (base > 0 ? Math.round((amount / base) * 10000) / 100 : null);
  type Acc = ReceiptDiscountSource & { rate: number | null | 'mixed' };
  const byKey = new Map<string, Acc>();
  for (const line of lines ?? []) {
    for (const d of line.discounts ?? []) {
      const amount = Number(d.amount || 0);
      if (!(amount > 0)) continue;
      const src = sourceOf(d);
      const rate = d.discountType === 'PERCENTAGE' && Number(d.value) > 0 ? Number(d.value) : null;
      const row: Acc = byKey.get(src.key) ?? { ...src, amount: 0, percent: null, rate };
      if (row.rate !== rate) row.rate = 'mixed';
      row.amount = Math.round(row.amount * 100 + amount * 100) / 100;
      byKey.set(src.key, row);
    }
  }
  const list: ReceiptDiscountSource[] = [...byKey.values()]
    .map(({ rate, ...row }) => ({ ...row, percent: typeof rate === 'number' ? Math.min(rate, 100) : shareOf(row.amount) }))
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.amount - a.amount);
  if (totalDiscount !== undefined) {
    const listed = list.reduce((a, b) => a + Math.round(b.amount * 100), 0);
    const gap = Math.round(Number(totalDiscount || 0) * 100) - listed;
    if (gap > 0) list.push({ key: 'other', kind: 'other', label: 'Other discount', amount: gap / 100, percent: shareOf(gap / 100) });
  }
  return list;
}

/** components/gui/pos/print/receipt-discount-rows.tsx */
export function discountRowsHtml(sources: ReceiptDiscountSource[], formatMoney: (n: number) => string, colSpan = 5): string {
  if (sources.length === 0) return '';
  return (
    `<tr><td colspan="${colSpan}" style="${style({ border: 'none', padding: '4px 0 0', fontSize: 11, fontWeight: 700 })}">Discount details</td></tr>` +
    sources
      .map(
        (s) =>
          `<tr><td colspan="${colSpan - 1}" style="${style({ border: 'none', padding: '0 0 0 8px', fontSize: 11, textAlign: 'left', whiteSpace: 'normal', wordBreak: 'break-word' })}">· ${esc(discountSourceLabel(s))}</td>` +
          `<td style="${style({ border: 'none', padding: 0, fontSize: 11, textAlign: 'right', whiteSpace: 'nowrap' })}">-${esc(formatMoney(s.amount))}</td></tr>`,
      )
      .join('')
  );
}

// ---- lib/receipt-promotion-groups.ts ------------------------------------------------------------------------------

interface LinePromotion {
  promotionId: string;
  title: string;
  units: number | null;
  amount: number;
}

export interface ReceiptPromotionGroup {
  promotionId: string;
  title: string;
  saved: number;
  lineIds: string[];
}

export interface ReceiptPromotionLayout<T> {
  lines: T[];
  groupStartingAt: Map<string, ReceiptPromotionGroup>;
  groupEndingAt: Map<string, ReceiptPromotionGroup>;
  inGroup: Set<string>;
}

export function layoutReceiptPromotions<T extends { orderDetailId: string; promotions?: LinePromotion[] | null }>(lines: T[] | null | undefined): ReceiptPromotionLayout<T> {
  const list = lines ?? [];
  const groups = new Map<string, ReceiptPromotionGroup>();
  const ownerOf = new Map<string, string>();
  for (const line of list) {
    const promos = line.promotions ?? [];
    for (const p of promos) {
      const g = groups.get(p.promotionId) ?? { promotionId: p.promotionId, title: p.title, saved: 0, lineIds: [] };
      g.saved = Math.round(g.saved * 100 + Number(p.amount || 0) * 100) / 100;
      groups.set(p.promotionId, g);
    }
    const owner = [...promos].sort((a, b) => (b.units ?? 0) - (a.units ?? 0) || b.amount - a.amount)[0];
    if (owner) ownerOf.set(line.orderDetailId, owner.promotionId);
  }
  const out: T[] = [];
  const placed = new Set<string>();
  const groupStartingAt = new Map<string, ReceiptPromotionGroup>();
  const groupEndingAt = new Map<string, ReceiptPromotionGroup>();
  for (const line of list) {
    if (placed.has(line.orderDetailId)) continue;
    const promotionId = ownerOf.get(line.orderDetailId);
    if (!promotionId) {
      out.push(line);
      placed.add(line.orderDetailId);
      continue;
    }
    const group = groups.get(promotionId)!;
    const members = list.filter((l) => ownerOf.get(l.orderDetailId) === promotionId);
    group.lineIds = members.map((m) => m.orderDetailId);
    for (const m of members) {
      out.push(m);
      placed.add(m.orderDetailId);
    }
    groupStartingAt.set(members[0]!.orderDetailId, group);
    groupEndingAt.set(members[members.length - 1]!.orderDetailId, group);
  }
  return { lines: out, groupStartingAt, groupEndingAt, inGroup: new Set(ownerOf.keys()) };
}

const promoCell = { borderTopWidth: 0, borderBottomWidth: 0, fontSize: 11 };

/** components/gui/pos/print/receipt-promotion-rows.tsx ReceiptPromotionHeaderRow */
export const promotionHeaderHtml = (group: ReceiptPromotionGroup, colSpan = 5) =>
  `<tr><td colspan="${colSpan}" style="${style({ ...promoCell, paddingTop: 4, fontWeight: 700, borderTop: '1px dashed #000' })}">★ PROMOTION: ${esc(group.title)}</td></tr>`;

/** ReceiptPromotionFooterRow */
export const promotionFooterHtml = (group: ReceiptPromotionGroup, formatMoney: (n: number) => string, colSpan = 5) =>
  `<tr><td colspan="${colSpan}" style="${style({ ...promoCell, textAlign: 'right', fontStyle: 'italic', paddingBottom: 4, borderBottom: '1px dashed #000' })}">${esc(group.saved > 0 ? `Promotion saving: -${formatMoney(group.saved)}` : 'Promotion applied')}</td></tr>`;

/** The line clamp style of INVOICE_RECEIPT fields 4 and 5 ("limit product name" to N lines). */
export function nameClamp(invoiceReceipt: string[]): Record<string, string | number> {
  return invoiceReceipt[4] === '1'
    ? { overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: Number(invoiceReceipt[5] || 1), WebkitBoxOrient: 'vertical' }
    : {};
}

/** The modifier (option) name of an order modifier, from the product's modifiers. */
export function modifierName(line: TemplateLine, modifierItemId: string): string | null | undefined {
  return (line.productVariant?.basicProduct?.modifiers ?? []).flatMap((m) => m.items ?? []).find((f) => f?.id === modifierItemId)?.name;
}
