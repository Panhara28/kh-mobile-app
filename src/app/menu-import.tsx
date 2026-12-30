import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { categoriesCreatable, perSubCategory, type ImportPlan, type SkipReason } from '@/local/menu-import/plan';
import { useSession } from '@/lib/session';
import { Button, Card } from '@/ui/components';
import { ScreenHeader } from '@/ui/screen-header';
import { ErrorState, LoadingState } from '@/ui/states';
import { Text } from '@/ui/text';
import { colors, font, radius, space } from '@/ui/theme';

interface Answer {
  plan: ImportPlan;
  onlyForSale: boolean;
  onlyInStock: boolean;
  applied: boolean;
  backup: string | null;
}

/**
 * The restaurant menu import (local/menu-import), owner only: first the plan (category matches, what is added on sale
 * or hidden, what is skipped because it is there already, renames and hides), then one tap backs the data up and
 * imports it in one transaction, and the report shows what was done. Safe to open again: a second import adds nothing.
 */
export default function MenuImportScreen() {
  const { t } = useTranslation();
  const { api } = useSession();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const ask = useCallback((dryRun: boolean) => api.call<{ result: Answer }>('POST', '/api/local/menu-import', { dryRun }).then((r) => r.result), [api]);

  useEffect(() => {
    let live = true;
    ask(true).then(
      (a) => live && setAnswer(a),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [ask]);

  function confirmImport(plan: ImportPlan) {
    Alert.alert(t('mimport.confirmTitle'), t('mimport.confirmText', { add: plan.add.length, rename: plan.rename.length, hide: plan.hide.length }) + (plan.missing.length > 0 ? `\n\n${t('mimport.confirmCategories', { count: plan.missing.length })}` : ''), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mimport.import'),
        onPress: () =>
          void (async () => {
            setBusy(true);
            try {
              setAnswer(await ask(false));
            } catch (e) {
              Alert.alert(t('mimport.failed'), e instanceof Error ? e.message : undefined);
            } finally {
              setBusy(false);
            }
          })(),
      },
    ]);
  }

  if (!answer) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title={t('mimport.title')} />
        {error ? <ErrorState error={error} onRetry={() => { setError(null); void ask(true).then(setAnswer, setError); }} /> : <LoadingState />}
      </SafeAreaView>
    );
  }

  const { plan } = answer;
  const added = plan.add.filter((a) => a.active);
  const hidden = plan.add.filter((a) => !a.active);
  const creatable = categoriesCreatable(plan);
  const work = plan.add.length + plan.rename.length + plan.hide.length;
  const reason = (r: SkipReason) => t(`mimport.skip_${r}`);
  const done = answer.applied;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader title={t('mimport.title')} />
      <ScrollView contentContainerStyle={styles.content}>
        {done ? (
          <Card style={{ ...styles.card, ...styles.ok }}>
            <Text style={styles.heading}>{t('mimport.doneTitle')}</Text>
            <Text style={styles.body}>{t('mimport.doneText', { on: added.length, hidden: hidden.length, rename: plan.rename.length, hide: plan.hide.length })}</Text>
            {answer.backup ? <Text style={styles.muted}>{t('mimport.backupAt', { path: answer.backup.replace(/^file:\/\//, '') })}</Text> : null}
          </Card>
        ) : (
          <Text style={styles.lead}>{t('mimport.intro')}</Text>
        )}

        {answer.onlyInStock ? <Text style={styles.warn}>{t('mimport.warnInStock')}</Text> : null}
        {!answer.onlyForSale ? <Text style={styles.warn}>{t('mimport.warnForSale')}</Text> : null}

        <Card style={styles.card}>
          <Text style={styles.heading}>{t('mimport.categories')}</Text>
          {plan.categories.map((c) => (
            <Text key={`${c.parent}/${c.sub}`} style={[styles.row, !c.id && !creatable && styles.bad]}>
              {`${c.id ? '✓' : creatable ? '＋' : '✗'} ${c.parent} › ${c.sub}${c.why && !creatable ? ` · ${t(`mimport.why_${c.why}`, { parent: c.parent, sub: c.sub })}` : ''}`}
            </Text>
          ))}
          {plan.missing.length > 0 ? <Text style={creatable ? styles.muted : styles.warn}>{t(creatable ? 'mimport.willCreate' : 'mimport.missing')}</Text> : null}
        </Card>

        <Card style={styles.card}>
          <Text style={styles.heading}>{t(done ? 'mimport.addedTitle' : 'mimport.addTitle', { count: plan.add.length })}</Text>
          {perSubCategory(plan.add).map((r) => (
            <Text key={`${r.parent}/${r.sub}`} style={styles.row}>{`${r.sub}: ${r.count}`}</Text>
          ))}
          <Text style={styles.muted}>{t('mimport.split', { on: added.length, hidden: hidden.length })}</Text>
        </Card>

        {hidden.length > 0 ? (
          <Card style={styles.card}>
            <Text style={styles.heading}>{t('mimport.hiddenTitle', { count: hidden.length })}</Text>
            <Text style={styles.muted}>{t('mimport.hiddenHint')}</Text>
            {hidden.map(({ dish }) => (
              <Text key={dish.code} style={styles.row}>{`${dish.code} ${dish.km} · ${dish.price === null ? t('mimport.noPrice') : `${dish.price.toLocaleString('en-US')}៛`} · ${dish.status}`}</Text>
            ))}
          </Card>
        ) : null}

        {plan.skip.length > 0 ? (
          <Card style={styles.card}>
            <Text style={styles.heading}>{t('mimport.skipTitle', { count: plan.skip.length })}</Text>
            {plan.skip.map((s) => (
              <Text key={s.dish.code} style={styles.row}>{`${s.dish.code} ${s.dish.km} · ${reason(s.reason)}${s.productTitle !== s.dish.km ? ` (${s.productTitle})` : ''}`}</Text>
            ))}
          </Card>
        ) : null}

        {plan.rename.length > 0 || plan.hide.length > 0 || plan.otherWrongWord.length > 0 ? (
          <Card style={styles.card}>
            <Text style={styles.heading}>{t('mimport.fixesTitle')}</Text>
            {plan.rename.map((r) => (
              <Text key={r.productId} style={styles.row}>{`${r.from} → ${r.to}`}</Text>
            ))}
            {plan.hide.map((h) => (
              <Text key={h.productId} style={styles.row}>{t('mimport.hideRow', { code: h.code, name: h.title })}</Text>
            ))}
            {plan.otherWrongWord.map((n) => (
              <Text key={n} style={styles.muted}>{t('mimport.otherWrong', { name: n })}</Text>
            ))}
          </Card>
        ) : null}

        {!done ? (
          <View style={styles.actions}>
            <Text style={styles.muted}>{t('mimport.backupFirst')}</Text>
            <Button title={work > 0 ? t('mimport.importN', { count: work }) : t('mimport.nothing')} size="lg" loading={busy} disabled={busy || !creatable || work === 0} onPress={() => confirmImport(plan)} />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.page },
  content: { padding: space.md, gap: space.md, paddingBottom: 64 },
  card: { padding: space.md, gap: 4, borderRadius: radius.lg },
  ok: { borderWidth: 1, borderColor: colors.success },
  heading: { fontSize: font.body, fontWeight: '700', color: colors.foreground, marginBottom: 4 },
  body: { fontSize: font.body, color: colors.foreground, lineHeight: 22 },
  lead: { fontSize: font.small, color: colors.mutedForeground, lineHeight: 20 },
  row: { fontSize: font.small, color: colors.foreground, lineHeight: 22 },
  bad: { color: colors.destructive, fontWeight: '700' },
  muted: { fontSize: font.small, color: colors.mutedForeground, lineHeight: 20 },
  warn: { fontSize: font.small, color: colors.destructive, lineHeight: 20 },
  actions: { gap: space.sm },
});
