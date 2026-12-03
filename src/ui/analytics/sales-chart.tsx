import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { axisTicks, compact, type Bucket } from '@/lib/analytics';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

const AXIS_W = 38;
const LABEL_H = 20;
const MAX_BAR = 24;
const GAP = 2;
const RADIUS = 4;
const GRID = '#eceef3';
const AXIS_TEXT = '#8a90a0';

/**
 * Sales over the period as columns, one series in the brand blue (so no legend: the card title
 * names it). Thin columns with a 4px rounded top on one baseline, a few clean axis steps, and a
 * handful of x labels. Tap a column (the whole slot is the target) to read its sales above the chart.
 */
export function SalesChart({
  buckets,
  height = 190,
  format,
  shortLabel,
  longLabel,
  hint,
}: {
  buckets: Bucket[];
  height?: number;
  format: (v: number) => string;
  /** Under the axis, e.g. "Mon", "14", "Jan". */
  shortLabel: (b: Bucket) => string;
  /** In the readout, e.g. "Mon 1 Dec". */
  longLabel: (b: Bucket) => string;
  /** Readout text before a column is picked. */
  hint: string;
}) {
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked != null && picked < buckets.length ? picked : null;

  const max = Math.max(0, ...buckets.map((b) => b.amount));
  const ticks = axisTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const plotH = height - LABEL_H - 8;
  const plotW = Math.max(0, width - AXIS_W);
  const slot = buckets.length ? plotW / buckets.length : 0;
  const barW = Math.max(2, Math.min(MAX_BAR, slot - GAP));
  const y = (v: number) => 8 + plotH - (v / top) * plotH;
  const step = Math.max(1, Math.ceil(buckets.length / 6));
  const labelAt = (i: number) => i % step === 0 || i === buckets.length - 1;

  return (
    <View style={styles.wrap}>
      <View style={styles.readout}>
        {sel != null ? (
          <>
            <Text style={styles.readValue}>{format(buckets[sel]!.amount)}</Text>
            <Text style={styles.readLabel}>{longLabel(buckets[sel]!)}</Text>
          </>
        ) : (
          <Text style={styles.readLabel}>{hint}</Text>
        )}
      </View>
      <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 ? (
          <Svg width={width} height={height}>
            {ticks.map((tk) => (
              <Line key={`g${tk}`} x1={AXIS_W} x2={width} y1={y(tk)} y2={y(tk)} stroke={GRID} strokeWidth={1} />
            ))}
            {ticks.map((tk) => (
              <SvgText key={`t${tk}`} x={AXIS_W - 6} y={y(tk) + 3.5} fontSize={10} fill={AXIS_TEXT} textAnchor="end">
                {compact(tk)}
              </SvgText>
            ))}
            {buckets.map((b, i) => {
              const cx = AXIS_W + slot * i + slot / 2;
              const h = (b.amount / top) * plotH;
              const dim = sel != null && sel !== i;
              return (
                <ColumnShape key={b.key} x={cx - barW / 2} w={barW} h={h} base={y(0)} color={colors.brandFrom} opacity={dim ? 0.35 : 1} />
              );
            })}
            {buckets.map((b, i) =>
              labelAt(i) ? (
                <SvgText key={`x${b.key}`} x={AXIS_W + slot * i + slot / 2} y={height - 4} fontSize={10} fill={AXIS_TEXT} textAnchor="middle">
                  {shortLabel(b)}
                </SvgText>
              ) : null,
            )}
            {/* tap targets: the whole slot, taller than the column */}
            {buckets.map((b, i) => (
              <Rect
                key={`h${b.key}`}
                x={AXIS_W + slot * i}
                y={0}
                width={slot}
                height={height}
                fill="transparent"
                onPress={() => setPicked((p) => (p === i ? null : i))}
              />
            ))}
          </Svg>
        ) : null}
      </View>
    </View>
  );
}

/** A column with a rounded top and a square foot on the baseline. */
function ColumnShape({ x, w, h, base, color, opacity }: { x: number; w: number; h: number; base: number; color: string; opacity: number }) {
  if (h <= 0) return null;
  const r = Math.min(RADIUS, w / 2, h);
  const t = base - h;
  const d = `M${x},${base} L${x},${t + r} Q${x},${t} ${x + r},${t} L${x + w - r},${t} Q${x + w},${t} ${x + w},${t + r} L${x + w},${base} Z`;
  return <Path d={d} fill={color} opacity={opacity} />;
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  readout: { minHeight: 40, justifyContent: 'center' },
  readValue: { fontSize: 20, fontWeight: '800', color: colors.foreground },
  readLabel: { fontSize: 12.5, color: colors.mutedForeground },
});
