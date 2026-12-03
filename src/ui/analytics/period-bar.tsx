import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PERIODS, type Period } from '@/lib/analytics';
import { dayText, parseDay } from '@/lib/dates';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';
import { monthTitle, shortDate, weekdaysMondayFirst } from './format';

/**
 * Today / 7 days / 1 month / 1 year / Custom, as pills on the blue header. Custom opens a sheet with a
 * month calendar: tap the first day, then the last (no native picker needed, so it runs in Expo Go).
 */
export function PeriodBar({
  period,
  custom,
  onChange,
}: {
  period: Period;
  custom: { from: string; to: string };
  onChange: (period: Period, custom?: { from: string; to: string }) => void;
}) {
  const { t, i18n } = useTranslation();
  const [sheet, setSheet] = useState(false);

  const customLabel =
    period === 'custom' ? `${shortDate(parseDay(custom.from), i18n.language)} – ${shortDate(parseDay(custom.to), i18n.language)}` : t('home.period_custom');

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
        {PERIODS.map((p) => {
          const on = p === period;
          return (
            <Pressable
              key={p}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => (p === 'custom' ? setSheet(true) : onChange(p))}
              style={({ pressed }) => [styles.pill, on && styles.pillOn, pressed && styles.pressed]}
            >
              {p === 'custom' ? <CalendarDays size={14} color={on ? colors.brandFrom : '#fff'} strokeWidth={2.2} /> : null}
              <Text style={[styles.pillText, on && styles.pillTextOn]} numberOfLines={1}>
                {p === 'custom' ? customLabel : t(`home.period_${p}`)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {sheet ? (
        <RangeSheet
          initial={custom}
          onClose={() => setSheet(false)}
          onApply={(range) => {
            setSheet(false);
            onChange('custom', range);
          }}
        />
      ) : null}
    </>
  );
}

const sameDay = (a: Date | null, b: Date | null) => !!a && !!b && dayText(a) === dayText(b);

function RangeSheet({
  initial,
  onClose,
  onApply,
}: {
  initial: { from: string; to: string };
  onClose: () => void;
  onApply: (range: { from: string; to: string }) => void;
}) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const today = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 12);
  const [from, setFrom] = useState<Date | null>(() => parseDay(initial.from));
  const [to, setTo] = useState<Date | null>(() => parseDay(initial.to));
  const start = to ?? from ?? today;
  const [month, setMonth] = useState(() => ({ y: start.getFullYear(), m: start.getMonth() }));

  // first tap picks the first day, the second the last (swapped if it comes earlier)
  function tap(d: Date) {
    if (!from || to) {
      setFrom(d);
      setTo(null);
    } else if (d < from) {
      setTo(from);
      setFrom(d);
    } else {
      setTo(d);
    }
  }

  const shift = (n: number) => setMonth(({ y, m }) => ({ y: new Date(y, m + n, 1).getFullYear(), m: new Date(y, m + n, 1).getMonth() }));
  const isFuture = (y: number, m: number) => y > today.getFullYear() || (y === today.getFullYear() && m > today.getMonth());

  // the month's days, Monday first, with blanks before the 1st
  const first = new Date(month.y, month.m, 1, 12);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(month.y, month.m + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: count }, (_, i) => new Date(month.y, month.m, i + 1, 12))];
  while (cells.length % 7) cells.push(null);

  const summary = from ? `${shortDate(from, i18n.language, true)} – ${to ? shortDate(to, i18n.language, true) : '…'}` : '…';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('common.close')} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}>
        <View style={styles.grabber} />
        <Text style={styles.sheetTitle}>{t('home.pickDates')}</Text>
        <Text style={styles.summary}>{summary}</Text>

        <View style={styles.monthBar}>
          <Pressable onPress={() => shift(-1)} hitSlop={8} style={({ pressed }) => [styles.navButton, pressed && styles.pressed]} accessibilityRole="button">
            <ChevronLeft size={20} color={colors.foreground} />
          </Pressable>
          <Text style={styles.monthTitle}>{monthTitle(month.y, month.m, i18n.language)}</Text>
          <Pressable
            onPress={() => shift(1)}
            disabled={isFuture(new Date(month.y, month.m + 1, 1).getFullYear(), new Date(month.y, month.m + 1, 1).getMonth())}
            hitSlop={8}
            style={({ pressed }) => [styles.navButton, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <ChevronRight size={20} color={isFuture(new Date(month.y, month.m + 1, 1).getFullYear(), new Date(month.y, month.m + 1, 1).getMonth()) ? colors.border : colors.foreground} />
          </Pressable>
        </View>

        <View style={styles.week}>
          {weekdaysMondayFirst(i18n.language).map((w) => (
            <Text key={w} style={styles.weekday} numberOfLines={1}>
              {w}
            </Text>
          ))}
        </View>
        <View style={styles.grid}>
          {cells.map((d, i) => {
            if (!d) return <View key={`b${i}`} style={styles.cell} />;
            const future = d > today;
            const isFrom = sameDay(d, from);
            const isTo = sameDay(d, to);
            const between = !!from && !!to && d > from && d < to;
            const edge = isFrom || isTo;
            return (
              <View key={dayText(d)} style={[styles.cell, (between || (edge && from && to && !sameDay(from, to))) && styles.cellBand, isFrom && to && styles.bandStart, isTo && styles.bandEnd]}>
                <Pressable
                  disabled={future}
                  onPress={() => tap(d)}
                  style={({ pressed }) => [styles.day, edge && styles.dayOn, pressed && !edge && styles.dayPressed]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: edge, disabled: future }}
                >
                  <Text style={[styles.dayText, sameDay(d, today) && styles.today, edge && styles.dayTextOn, future && styles.dayFuture]}>{d.getDate()}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>

        <View style={styles.actions}>
          <Pressable onPress={onClose} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.secondaryText}>{t('common.cancel')}</Text>
          </Pressable>
          <Pressable
            disabled={!from}
            onPress={() => from && onApply({ from: dayText(from), to: dayText(to ?? from) })}
            style={({ pressed }) => [styles.primary, !from && styles.disabled, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>{t('home.apply')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const CELL = `${100 / 7}%` as const;

const styles = StyleSheet.create({
  row: { gap: 8 },
  pill: {
    height: '100%',
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  pillOn: { backgroundColor: '#fff', borderColor: '#fff' },
  pillText: { fontSize: 13.5, fontWeight: '600', color: '#fff' },
  pillTextOn: { color: colors.brandFrom, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },

  backdrop: { flex: 1, backgroundColor: 'rgba(3, 10, 30, 0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 10, gap: 10, width: '100%', maxWidth: 520, alignSelf: 'center' },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: '#e3e6ee', marginBottom: 4 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: colors.foreground },
  summary: { fontSize: 14, fontWeight: '600', color: colors.brandFrom },

  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  navButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.muted },
  monthTitle: { fontSize: 16, fontWeight: '700', color: colors.foreground },
  week: { flexDirection: 'row' },
  weekday: { width: CELL, textAlign: 'center', fontSize: 11.5, color: colors.mutedForeground },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: CELL, height: 42, alignItems: 'center', justifyContent: 'center', marginVertical: 1 },
  cellBand: { backgroundColor: colors.brandSoft },
  bandStart: { borderTopLeftRadius: 21, borderBottomLeftRadius: 21 },
  bandEnd: { borderTopRightRadius: 21, borderBottomRightRadius: 21 },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: colors.brandFrom },
  dayPressed: { backgroundColor: colors.muted },
  dayText: { fontSize: 14.5, color: colors.foreground },
  today: { fontWeight: '800', color: colors.brandFrom },
  dayTextOn: { color: '#fff', fontWeight: '800' },
  dayFuture: { color: '#c9ccd4' },

  actions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  secondary: { flex: 1, height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.muted },
  secondaryText: { fontSize: 15, fontWeight: '700', color: colors.foreground },
  primary: { flex: 1, height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brandFrom },
  primaryText: { fontSize: 15, fontWeight: '700', color: '#fff' },
});
