import { router, type Href } from 'expo-router';
import { Check, ChevronRight, Lock } from 'lucide-react-native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StartPart, StartStep } from '@/lib/getting-started';
import { useGettingStarted } from '@/lib/use-getting-started';
import { Badge, Button } from '@/ui/components';
import { ScreenHeader } from '@/ui/screen-header';
import { LoadingState } from '@/ui/states';
import { Text } from '@/ui/text';
import { colors, font, radius, shadow, space } from '@/ui/theme';

/**
 * Get started: the small restaurant's path from a new store to a working day, step by step. The one-time setup
 * (store, categories, products, tables, payment, staff), then the day (open the shift, take an order, take payment,
 * close the shift). Each step is checked against the store's data and ticks itself when done; a step whose earlier
 * steps are missing is locked and says which one comes first. Tapping a step opens the screen where it is done.
 */
export default function GettingStartedScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { steps, progress, next, loading, reload } = useGettingStarted();
  const [refreshing, setRefreshing] = useState(false);

  function open(step: StartStep) {
    if (step.status === 'locked' && step.blockedBy) {
      const first = steps.find((s) => s.key === step.blockedBy);
      Alert.alert(t('start.lockedTitle'), t('start.lockedText', { step: t(`start.${step.key}.title`), first: t(`start.${step.blockedBy}.title`) }), [
        { text: t('common.cancel'), style: 'cancel' },
        ...(first ? [{ text: t('start.goFirst'), onPress: () => router.push(first.route as Href) }] : []),
      ]);
      return;
    }
    router.push(step.route as Href);
  }

  const section = (part: StartPart) => {
    const list = steps.filter((s) => s.part === part);
    return (
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t(`start.part_${part}`)}</Text>
        <Text style={styles.sectionHint}>{t(`start.part_${part}_hint`)}</Text>
        <View style={styles.list}>
          {list.map((s, i) => (
            <StepRow key={s.key} step={s} number={steps.indexOf(s) + 1} current={next?.key === s.key} last={i === list.length - 1} onPress={() => open(s)} />
          ))}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScreenHeader title={t('start.title')} />
      {loading && !refreshing && steps.every((s) => s.status === 'unknown') ? (
        <LoadingState />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xl }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await reload();
                setRefreshing(false);
              }}
            />
          }
        >
          <View style={styles.hero}>
            <Text style={styles.heroTitle}>{progress.complete ? t('start.readyTitle') : t('start.introTitle')}</Text>
            <Text style={styles.heroText}>{progress.complete ? t('start.readyText') : t('start.introText')}</Text>
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${(progress.done / progress.total) * 100}%` }]} />
            </View>
            <Text style={styles.heroCount}>{t('start.progress', { done: progress.done, total: progress.total })}</Text>
            {next ? <Button title={`${t('start.next')}: ${t(`start.${next.key}.title`)}`} onPress={() => open(next)} /> : null}
          </View>
          {section('setup')}
          {section('daily')}
          <Text style={styles.footnote}>{t('start.footnote')}</Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function StepRow({ step, number, current, last, onPress }: { step: StartStep; number: number; current: boolean; last: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  const done = step.status === 'done';
  const locked = step.status === 'locked';
  const status = done
    ? step.count != null && step.key !== 'takeOrder'
      ? t('start.doneCount', { count: step.count })
      : t('start.done')
    : locked && step.blockedBy
      ? t('start.needsFirst', { first: t(`start.${step.blockedBy}.title`) })
      : step.status === 'unknown'
        ? t('start.unknown')
        : null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: locked, checked: done }}
      style={({ pressed }) => [styles.row, !last && styles.rowLine, current && styles.rowCurrent, pressed && styles.pressed]}
    >
      <View style={[styles.mark, done && styles.markDone, locked && styles.markLocked, current && styles.markCurrent]}>
        {done ? (
          <Check size={16} color="#fff" strokeWidth={3} />
        ) : locked ? (
          <Lock size={14} color={colors.mutedForeground} strokeWidth={2.4} />
        ) : (
          <Text style={[styles.markText, current && styles.markTextCurrent]}>{number}</Text>
        )}
      </View>
      <View style={styles.flex}>
        <View style={styles.titleRow}>
          <Text style={[styles.stepTitle, locked && styles.dim]}>{t(`start.${step.key}.title`)}</Text>
          {step.optional ? <Badge tone="outline" text={t('start.optional')} /> : null}
          {current ? <Badge tone="info" text={t('start.now')} /> : null}
        </View>
        <Text style={[styles.stepText, locked && styles.dim]}>{t(`start.${step.key}.text`)}</Text>
        {status ? <Text style={[styles.status, done ? styles.statusDone : locked ? styles.statusLocked : styles.statusUnknown]}>{status}</Text> : null}
      </View>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.page },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  content: { padding: space.lg, gap: space.lg },

  hero: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, gap: space.sm, ...shadow.card },
  heroTitle: { fontSize: font.title, fontWeight: '800', color: colors.foreground },
  heroText: { fontSize: font.body, color: colors.mutedForeground, lineHeight: font.lineHeight },
  bar: { height: 8, borderRadius: radius.full, backgroundColor: colors.muted, overflow: 'hidden', marginTop: space.xs },
  barFill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.success },
  heroCount: { fontSize: font.small, fontWeight: '700', color: colors.foreground, marginBottom: space.xs },

  section: { gap: space.xs },
  sectionTitle: { fontSize: font.body, fontWeight: '800', color: colors.foreground },
  sectionHint: { fontSize: font.small, color: colors.mutedForeground, marginBottom: space.xs },
  list: { backgroundColor: colors.card, borderRadius: radius.lg, overflow: 'hidden', ...shadow.card },

  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  rowCurrent: { backgroundColor: colors.infoBg },
  mark: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.border, backgroundColor: colors.card },
  markDone: { backgroundColor: colors.success, borderColor: colors.success },
  markLocked: { backgroundColor: colors.muted, borderColor: colors.muted },
  markCurrent: { borderColor: colors.primary },
  markText: { fontSize: font.small, fontWeight: '800', color: colors.mutedForeground },
  markTextCurrent: { color: colors.primary },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  stepTitle: { fontSize: font.body, fontWeight: '700', color: colors.foreground },
  stepText: { fontSize: font.small, color: colors.mutedForeground, marginTop: 2, lineHeight: 19 },
  dim: { opacity: 0.6 },
  status: { fontSize: font.small, fontWeight: '700', marginTop: space.xs },
  statusDone: { color: colors.success },
  statusLocked: { color: colors.warning },
  statusUnknown: { color: colors.mutedForeground },

  footnote: { fontSize: font.small, color: colors.mutedForeground, textAlign: 'center', paddingHorizontal: space.lg },
});
