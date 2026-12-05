import { router } from 'expo-router';
import { ListChecks } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { useGettingStarted } from '@/lib/use-getting-started';
import { useStoreKind } from '@/lib/use-modules';
import { Button } from '@/ui/components';
import { Text } from '@/ui/text';
import { colors, font, radius, space } from '@/ui/theme';

/**
 * Home's "Get started" card for the owner while the restaurant's one-time setup is not finished: how far it is and
 * the step to do now. It goes away by itself once the setup is done (the checklist stays under the menu).
 */
export function GettingStartedCard() {
  const { t } = useTranslation();
  const kind = useStoreKind();
  const { steps, progress, next, loading } = useGettingStarted();
  const setupDone = steps.find((s) => s.key === 'setup')?.status === 'done';
  // a mart or a cinema has its own path; a new store is a mart until its setup chooses, so it is shown then
  if (loading || progress.complete || (setupDone && kind.type && kind.type !== 'RESTAURANT')) return null;

  return (
    <View style={styles.card}>
      <Pressable onPress={() => router.push('/getting-started')} accessibilityRole="button" style={({ pressed }) => [styles.head, pressed && styles.pressed]}>
        <View style={styles.icon}>
          <ListChecks size={20} color={colors.brandFrom} strokeWidth={2.2} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.title}>{t('start.cardTitle')}</Text>
          <Text style={styles.sub}>{t('start.progress', { done: progress.done, total: progress.total })}</Text>
        </View>
        <Text style={styles.link}>{t('start.seeAll')} ›</Text>
      </Pressable>
      <View style={styles.bar}>
        <View style={[styles.barFill, { width: `${(progress.done / progress.total) * 100}%` }]} />
      </View>
      {next ? (
        <>
          <Text style={styles.nextText}>
            {t('start.next')}: <Text style={styles.nextStep}>{t(`start.${next.key}.title`)}</Text>
          </Text>
          <Button title={t('start.continue')} size="sm" onPress={() => router.push(next.route as never)} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 16, gap: space.md, borderWidth: 1, borderColor: colors.brandSoft, boxShadow: '0px 1px 3px rgba(16, 24, 40, 0.06)' },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pressed: { opacity: 0.7 },
  icon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '800', color: colors.foreground },
  sub: { fontSize: 12.5, color: colors.mutedForeground, marginTop: 2 },
  link: { fontSize: 13, fontWeight: '700', color: colors.brandFrom },
  bar: { height: 6, borderRadius: radius.full, backgroundColor: colors.muted, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.success },
  nextText: { fontSize: font.small, color: colors.mutedForeground },
  nextStep: { fontSize: font.small, fontWeight: '700', color: colors.foreground },
});
