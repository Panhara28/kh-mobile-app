import type { Bucket } from '@/lib/analytics';
import { parseDay } from '@/lib/dates';

/** Month and weekday names, kept here so Khmer works the same on every phone (Intl data varies). */
const MONTHS: Record<'en' | 'km', string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  km: ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'],
};
/** Sunday first, like Date.getDay(). */
const WEEKDAYS: Record<'en' | 'km', string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  km: ['អាទិត្យ', 'ច័ន្ទ', 'អង្គារ', 'ពុធ', 'ព្រហ', 'សុក្រ', 'សៅរ៍'],
};

const lang = (language: string): 'en' | 'km' => (language === 'km' ? 'km' : 'en');

/** "3 Dec" (or "3 Dec 2026"). */
export function shortDate(d: Date | null, language: string, withYear = false): string {
  if (!d) return '…';
  const l = lang(language);
  return `${d.getDate()} ${MONTHS[l][d.getMonth()]}${withYear ? ` ${d.getFullYear()}` : ''}`;
}

/** Under a chart column: "09" (hour), "Mon" (7 days), "27" (day), "Jan" (month). */
export function bucketShort(b: Bucket, language: string, days: number): string {
  const l = lang(language);
  if (b.unit === 'hour') return String(b.key).padStart(2, '0');
  if (b.unit === 'month') return MONTHS[l][Number(b.key.slice(5, 7)) - 1] ?? b.key;
  const d = parseDay(b.key);
  if (!d) return b.key;
  return days <= 7 ? WEEKDAYS[l][d.getDay()]! : String(d.getDate());
}

/** In the chart readout: "09:00 – 10:00", "Mon 1 Dec", "Jan 2026". */
export function bucketLong(b: Bucket, language: string): string {
  const l = lang(language);
  if (b.unit === 'hour') {
    const h = Number(b.key);
    return `${String(h).padStart(2, '0')}:00 – ${String((h + 1) % 24).padStart(2, '0')}:00`;
  }
  if (b.unit === 'month') return `${MONTHS[l][Number(b.key.slice(5, 7)) - 1]} ${b.key.slice(0, 4)}`;
  const d = parseDay(b.key);
  return d ? `${WEEKDAYS[l][d.getDay()]} ${shortDate(d, language)}` : b.key;
}

/** "December 2026" style title for the calendar (short month in Khmer and English alike). */
export function monthTitle(year: number, month: number, language: string): string {
  return `${MONTHS[lang(language)][month]} ${year}`;
}

/** Weekday names Monday first, for the calendar's header row. */
export function weekdaysMondayFirst(language: string): string[] {
  const w = WEEKDAYS[lang(language)];
  return [...w.slice(1), w[0]!];
}
