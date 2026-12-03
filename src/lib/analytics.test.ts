import { axisTicks, bucketUnit, change, compact, figures, percentText, previousSpan, salesBuckets, spanDays, spanFor, spanRange } from './analytics';

const now = new Date(2026, 11, 3, 15, 30); // 3 Dec 2026
const line = (paid_at: string, total: number, qty = 1) => ({ paid_at, total_amount: String(total), qty });

describe('periods', () => {
  it('ends today and covers the right days', () => {
    expect(spanDays(spanFor('today', now)!)).toBe(1);
    expect(spanDays(spanFor('7d', now)!)).toBe(7);
    expect(spanDays(spanFor('1m', now)!)).toBe(30);
    const year = spanFor('1y', now)!;
    expect(spanRange(year)).toEqual({ start: '2026-01-01 00:00:00', end: '2026-12-03 23:59:59' });
  });

  it('reads custom dates and refuses a backwards range', () => {
    expect(spanRange(spanFor('custom', now, { from: '2026-11-01', to: '2026-11-15' })!)).toEqual({ start: '2026-11-01 00:00:00', end: '2026-11-15 23:59:59' });
    expect(spanFor('custom', now, { from: '2026-11-15', to: '2026-11-01' })).toBeNull();
    expect(spanFor('custom', now, { from: 'nope', to: '2026-11-01' })).toBeNull();
  });

  it('compares with the same number of days just before', () => {
    expect(spanRange(previousSpan(spanFor('7d', now)!))).toEqual({ start: '2026-11-20 00:00:00', end: '2026-11-26 23:59:59' });
    expect(spanRange(previousSpan(spanFor('today', now)!))).toEqual({ start: '2026-12-02 00:00:00', end: '2026-12-02 23:59:59' });
  });
});

describe('chart columns', () => {
  it('uses hours for a day, days up to two months, months beyond', () => {
    expect(bucketUnit(spanFor('today', now)!)).toBe('hour');
    expect(bucketUnit(spanFor('1m', now)!)).toBe('day');
    expect(bucketUnit(spanFor('1y', now)!)).toBe('month');
  });

  it('fills every hour of the day from the busy-hours report', () => {
    const b = salesBuckets(spanFor('today', now)!, [], [
      { week_of_day: 3, hore_of_week: 9, total_qty: 2, total_amount: 10 },
      { week_of_day: 3, hore_of_week: 9, total_qty: 1, total_amount: 2.5 },
      { week_of_day: 3, hore_of_week: 13, total_qty: 1, total_amount: 4 },
    ]);
    expect(b).toHaveLength(24);
    expect(b[9]!.amount).toBe(12.5);
    expect(b[13]!.amount).toBe(4);
    expect(b[0]!.amount).toBe(0);
  });

  it('fills every day, with no-sale days at 0', () => {
    const b = salesBuckets(spanFor('7d', now)!, [line('2026-11-28', 5), line('2026-11-28', 7), line('2026-12-03 10:00:00', 3)], []);
    expect(b.map((x) => x.key)).toEqual(['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
    expect(b.map((x) => x.amount)).toEqual([0, 12, 0, 0, 0, 0, 3]);
  });

  it('sums months over a year', () => {
    const b = salesBuckets(spanFor('1y', now)!, [line('2026-01-05', 10), line('2026-01-20', 5), line('2026-12-01', 1)], []);
    expect(b).toHaveLength(12);
    expect(b[0]).toEqual({ key: '2026-01', unit: 'month', amount: 15 });
    expect(b[11]).toEqual({ key: '2026-12', unit: 'month', amount: 1 });
  });
});

describe('figures', () => {
  it('adds up sales, items, profit and margin', () => {
    const f = figures([line('2026-12-03', 10, 2), line('2026-12-03', 30, 1)], [{ date: '2026-12-03', sale: 40, cost: -30, profit: 10 }]);
    expect(f).toEqual({ sales: 40, profit: 10, items: 3, margin: 0.25 });
    expect(figures([], []).margin).toBe(0);
  });

  it('compares with the previous period', () => {
    expect(change(120, 100)).toBeCloseTo(0.2);
    expect(change(80, 100)).toBeCloseTo(-0.2);
    expect(change(50, 0)).toBeNull();
    expect(percentText(0.123)).toBe('+12%');
    expect(percentText(-0.05)).toBe('-5%');
  });
});

describe('axis', () => {
  it('picks clean steps above the largest value', () => {
    expect(axisTicks(0)).toEqual([0]);
    expect(axisTicks(95)).toEqual([0, 50, 100]);
    expect(axisTicks(1240)).toEqual([0, 500, 1000, 1500]);
  });

  it('shortens big numbers', () => {
    expect(compact(950)).toBe('950');
    expect(compact(1500)).toBe('1.5K');
    expect(compact(12_000)).toBe('12K');
    expect(compact(3_400_000)).toBe('3.4M');
  });
});
