/**
 * Sales analytics for the Home dashboard: the period a staff member picks (today, 7 days, 1 month,
 * 1 year, or their own dates), the period just before it to compare with, and the sales cut into
 * chart buckets (hours for one day, days for up to two months, months beyond).
 */
import { dayText, parseDay, type DateRange } from './dates';
import type { HotHourRow, Metric, SaleLine } from './reports';
import { toKhPosTime } from './time';

export type Period = 'today' | '7d' | '1m' | '1y' | 'custom';
export const PERIODS: Period[] = ['today', '7d', '1m', '1y', 'custom'];

const n = (v: unknown) => Number(v) || 0;
const cents = (v: number) => Math.round(v * 100) / 100;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0);
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
const addDays = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12);
const DAY_MS = 86_400_000;

/** A period as whole days: the first and last day (noon, so time zones can't move them). */
export interface Span {
  from: Date;
  to: Date;
}

/** The days a period covers, ending today. "1y" is the last 12 calendar months, this one included. */
export function spanFor(period: Period, now: Date = new Date(), custom?: { from: string; to: string }): Span | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '1m':
      return { from: addDays(today, -29), to: today };
    case '1y':
      return { from: new Date(now.getFullYear(), now.getMonth() - 11, 1, 12), to: today };
    case 'custom': {
      const from = parseDay(custom?.from ?? '');
      const to = parseDay(custom?.to ?? '');
      return from && to && from <= to ? { from, to } : null;
    }
  }
}

/** Number of days in a span, both ends included. */
export const spanDays = (s: Span) => Math.round((startOfDay(s.to).getTime() - startOfDay(s.from).getTime()) / DAY_MS) + 1;

/** The span of the same length just before this one, to compare with ("vs previous 7 days"). */
export function previousSpan(s: Span): Span {
  const days = spanDays(s);
  return { from: addDays(s.from, -days), to: addDays(s.from, -1) };
}

/** The dates kh-pos report filters take. */
export function spanRange(s: Span): DateRange {
  return { start: toKhPosTime(startOfDay(s.from)), end: toKhPosTime(endOfDay(s.to)) };
}

export type BucketUnit = 'hour' | 'day' | 'month';

/** One column of the sales chart. `key` is "13" (hour), "2026-12-03" (day) or "2026-12" (month). */
export interface Bucket {
  key: string;
  unit: BucketUnit;
  amount: number;
}

/** Hours for a single day, days for up to 62 days, months beyond. */
export function bucketUnit(s: Span): BucketUnit {
  const days = spanDays(s);
  return days === 1 ? 'hour' : days <= 62 ? 'day' : 'month';
}

/**
 * The span's sales as chart columns, every column present (a day with no sales is a 0, not a gap).
 * Hours come from the busy-hours report (sales lines carry only the day).
 */
export function salesBuckets(s: Span, lines: SaleLine[], hours: HotHourRow[]): Bucket[] {
  const unit = bucketUnit(s);
  if (unit === 'hour') {
    const byHour = new Array<number>(24).fill(0);
    for (const h of hours) {
      const hour = n(h.hore_of_week);
      if (hour >= 0 && hour < 24) byHour[hour]! += n(h.total_amount);
    }
    return byHour.map((amount, hour) => ({ key: String(hour), unit, amount: cents(amount) }));
  }

  const keyOf = (date: string) => (unit === 'day' ? date.slice(0, 10) : date.slice(0, 7));
  const sums = new Map<string, number>();
  for (const l of lines) {
    const d = (l.paid_at ?? '').slice(0, 10);
    if (!d) continue;
    sums.set(keyOf(d), (sums.get(keyOf(d)) ?? 0) + n(l.total_amount));
  }

  const keys: string[] = [];
  if (unit === 'day') {
    for (let d = s.from; d <= s.to; d = addDays(d, 1)) keys.push(dayText(d));
  } else {
    for (let m = new Date(s.from.getFullYear(), s.from.getMonth(), 1, 12); m <= s.to; m = new Date(m.getFullYear(), m.getMonth() + 1, 1, 12)) {
      keys.push(dayText(m).slice(0, 7));
    }
  }
  return keys.map((key) => ({ key, unit, amount: cents(sums.get(key) ?? 0) }));
}

/** The headline figures of a period. */
export interface Figures {
  sales: number;
  profit: number;
  items: number;
  /** Profit as a share of sales, 0 to 1 (0 when nothing was sold). */
  margin: number;
}

export function figures(lines: SaleLine[], metrics: Metric[]): Figures {
  const sales = cents(lines.reduce((a, l) => a + n(l.total_amount), 0));
  const profit = cents(metrics.reduce((a, m) => a + n(m.profit), 0));
  const items = Math.round(lines.reduce((a, l) => a + n(l.qty), 0));
  return { sales, profit, items, margin: sales > 0 ? profit / sales : 0 };
}

/** Change from the previous period as a share (0.12 = +12%), or null when there is nothing to compare with. */
export function change(now: number, before: number): number | null {
  if (!before) return null;
  return (now - before) / Math.abs(before);
}

/** "+12%" / "-3%" / "+0%". */
export function percentText(share: number): string {
  const p = Math.round(share * 100);
  return `${p >= 0 ? '+' : ''}${p}%`;
}

/** Round axis steps: 0 and two or three clean values above the largest column. */
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0];
  const rough = max / 3;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
  const ticks = [0];
  for (let v = step; v < max + step; v += step) ticks.push(cents(v));
  return ticks;
}

/** "950", "1.2K", "12K", "3.4M" for axis labels. */
export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${trim(v / 1_000_000)}M`;
  if (a >= 1_000) return `${trim(v / 1_000)}K`;
  return trim(v);
}

const trim = (v: number) => (Math.abs(v) >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
