import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react-native';
import { percentText } from '@/lib/analytics';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

/**
 * One headline figure: a label, the value, and how it moved against the previous period
 * (arrow + signed percent, green when up, red when down; never colour alone).
 */
export function StatTile({
  label,
  value,
  icon,
  delta,
  compareLabel,
  note,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  /** Change vs the previous period as a share, or null when there is nothing to compare with. */
  delta?: number | null;
  compareLabel?: string;
  /** Shown instead of the change, e.g. for a ratio. */
  note?: string;
}) {
  const up = (delta ?? 0) >= 0;
  return (
    <View style={styles.tile}>
      <View style={styles.top}>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <View style={styles.icon}>{icon}</View>
      </View>
      <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      {delta != null ? (
        <View style={styles.deltaRow}>
          <View style={[styles.pill, up ? styles.pillUp : styles.pillDown]}>
            {up ? <ArrowUpRight size={13} color={colors.success} strokeWidth={2.6} /> : <ArrowDownRight size={13} color={colors.destructive} strokeWidth={2.6} />}
            <Text style={[styles.pillText, { color: up ? colors.success : colors.destructive }]}>{percentText(delta)}</Text>
          </View>
          {compareLabel ? (
            <Text style={styles.compare} numberOfLines={1}>
              {compareLabel}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text style={styles.compare} numberOfLines={1}>
          {note ?? ' '}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    minWidth: 0,
    padding: 14,
    gap: 6,
    borderRadius: 18,
    backgroundColor: '#fff',
    boxShadow: '0px 1px 3px rgba(16, 24, 40, 0.06), 0px 1px 2px rgba(16, 24, 40, 0.04)',
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  label: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: colors.mutedForeground },
  icon: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  value: { fontSize: 22, fontWeight: '800', color: colors.foreground },
  deltaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  pillUp: { backgroundColor: colors.successBg },
  pillDown: { backgroundColor: colors.destructiveBg },
  pillText: { fontSize: 12, fontWeight: '700' },
  compare: { flexShrink: 1, fontSize: 11.5, color: colors.mutedForeground },
});
