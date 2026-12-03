import { router, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, SlideInLeft, SlideOutLeft } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search, X } from 'lucide-react-native';
import type { RestaurantTable } from '@/lib/api';
import { formatMoney, type CurrencyCode } from '@/lib/money';
import { sortByLabel, type AppModule, type ModuleGroup } from '@/lib/modules';
import { applyOutbox } from '@/lib/offline/overlay';
import { useOffline } from '@/lib/offline/provider';
import { orderCounts } from '@/lib/order';
import { useSession } from '@/lib/session';
import { openGroups } from '@/lib/table-groups';
import { useBranch } from '@/lib/use-branch';
import { useModules } from '@/lib/use-modules';
import { ModuleIcon } from '@/ui/module-icon';
import { Text, TextInput } from '@/ui/text';
import { colors, font, radius, shadow, space } from '@/ui/theme';

const BRAND_FROM = colors.brandFrom;
const REFRESH_MS = 30_000;
/** Section order below the shortcuts (the daily modules are the shortcuts themselves). */
const SECTIONS: ModuleGroup[] = ['reports', 'stock', 'setup'];
const SHORTCUT_STEP = 84 + space.md;
const TABLE_STEP = 150 + space.md;
const MODULE_STEP = 120 + space.md;

/**
 * Everything to open from Home, in a full-screen drawer that slides in from the left: a search over what the role can open,
 * shortcuts to the daily work, the tables in use right now, and the other modules in rows.
 */
export function LauncherDrawer({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { user } = useSession();

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!visible) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(160)} style={[StyleSheet.absoluteFill, styles.backdrop]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')} />
      </Animated.View>
      <Animated.View entering={SlideInLeft.duration(220)} exiting={SlideOutLeft.duration(180)} style={styles.panel}>
        <View style={[styles.panelHead, { paddingTop: insets.top + space.md }]}>
          <View style={styles.mark}>
            <Image source={require('../../assets/brand/bongit-mark-white-icon.png')} style={styles.markImage} resizeMode="contain" accessibilityLabel="BongIT" />
          </View>
          <View style={styles.flex}>
            <Text style={styles.panelTitle} numberOfLines={1}>
              {user?.warehouse?.name ?? t('common.appName')}
            </Text>
            <Text style={styles.panelSub} numberOfLines={1}>
              {[user?.fullname || user?.username, user?.role?.role].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('common.close')} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
            <X size={20} color="#fff" strokeWidth={2.4} />
          </Pressable>
        </View>
        <HomeLauncher onNavigate={onClose} bottomSpace={insets.bottom + space.xl} />
      </Animated.View>
    </View>
  );
}

/** The launcher itself; also shown in place of the dashboard for roles that can't see sales. */
export function HomeLauncher({ onNavigate, bottomSpace = space.xl }: { onNavigate?: () => void; bottomSpace?: number }) {
  const { t, i18n } = useTranslation();
  const { data, state } = useOffline();
  const { currency, tableMode } = useBranch();
  const modules = useModules();
  const [query, setQuery] = useState('');
  const [tables, setTables] = useState<RestaurantTable[] | null>(null);
  const canTables = modules.some((m) => m.id === 'tables');

  const { syncVersion, online } = state;
  useEffect(() => {
    if (!canTables) return;
    const load = () => void data.tables().then((r) => setTables(r.data), () => undefined);
    load();
    const h = setInterval(load, REFRESH_MS);
    return () => clearInterval(h);
  }, [data, canTables, syncVersion, online]);

  /** Tables with guests right now (several groups count once per table). */
  const busy = useMemo(() => {
    if (!tables) return [];
    return tables
      .map((tb) => applyOutbox(tb, state.commands))
      .filter((tb) => openGroups(tb).length > 0 || tb.status === 'order_taken')
      .map((tb) => {
        const groups = openGroups(tb);
        const counts = groups.map((o) => orderCounts(o));
        return {
          table: tb,
          groups: groups.length,
          total: groups.reduce((a, o) => a + Number(o.totalAmount || 0), 0),
          portions: counts.reduce((a, c) => a + c.portions, 0),
          pending: counts.reduce((a, c) => a + c.pending, 0),
        };
      });
  }, [tables, state.commands]);

  const label = (m: AppModule) => t(m.titleKey);
  const shortcuts = sortByLabel(
    modules.filter((m) => m.group === 'daily' && m.id !== 'account'),
    label,
    i18n.language,
  );
  const found = query.trim()
    ? sortByLabel(
        modules.filter((m) => label(m).toLowerCase().includes(query.trim().toLowerCase())),
        label,
        i18n.language,
      )
    : [];

  const open = (route: string) => {
    onNavigate?.();
    router.push(route as Href);
  };
  const openTable = (tb: RestaurantTable) => {
    if (tableMode === 'TAG') return open('/tables');
    onNavigate?.();
    router.push({ pathname: '/table/[id]', params: { id: tb.id } });
  };

  return (
    <ScrollView style={styles.flex} contentContainerStyle={[styles.content, { paddingBottom: bottomSpace }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <View style={styles.search}>
        <Search size={18} color={colors.mutedForeground} strokeWidth={2.2} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('home.searchPlaceholder')}
          placeholderTextColor={colors.mutedForeground}
          style={styles.searchInput}
          returnKeyType="search"
          autoCorrect={false}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('common.close')}>
            <X size={18} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </View>

      {query.trim() ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('home.results', { count: found.length })}</Text>
          {found.length === 0 ? <Text style={styles.muted}>{t('home.noResults')}</Text> : null}
          {found.map((m) => (
            <Pressable key={m.id} onPress={() => open(m.route)} style={({ pressed }) => [styles.resultRow, pressed && styles.pressed]} accessibilityRole="button">
              <View style={styles.resultIcon}>
                <ModuleIcon id={m.id} size={22} color={BRAND_FROM} />
              </View>
              <Text style={styles.resultText}>{label(m)}</Text>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <>
          {shortcuts.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} snapToInterval={SHORTCUT_STEP} decelerationRate="fast">
              {shortcuts.map((m) => (
                <Pressable key={m.id} testID={`home-${m.id}`} onPress={() => open(m.route)} style={({ pressed }) => [styles.shortcut, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={label(m)}>
                  <View style={styles.shortcutTile}>
                    <ModuleIcon id={m.id} size={30} color={BRAND_FROM} />
                  </View>
                  <Text style={styles.shortcutText} numberOfLines={2}>
                    {label(m)}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {canTables ? (
            <View style={styles.section}>
              <SectionHeader title={t('home.tablesNow')} action={t('home.seeAll')} onAction={() => open('/tables')} />
              {busy.length === 0 ? (
                <Text style={styles.muted}>{tables ? t('home.noTablesInUse') : '…'}</Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} snapToInterval={TABLE_STEP} decelerationRate="fast">
                  {busy.map((b) => (
                    <Pressable key={b.table.id} onPress={() => openTable(b.table)} style={({ pressed }) => [styles.tableCard, pressed && styles.pressed]} accessibilityRole="button">
                      <View style={styles.tableTop}>
                        <Text style={styles.tableName} numberOfLines={1}>
                          {b.table.table_name}
                        </Text>
                        {b.groups > 1 ? <Text style={styles.groupChip}>{t('tables.groups', { count: b.groups })}</Text> : null}
                      </View>
                      <Text style={styles.tableTotal}>{formatMoney(b.total, currency as CurrencyCode)}</Text>
                      <Text style={styles.tableMeta}>{t('tables.items', { count: b.portions })}</Text>
                      {b.pending > 0 ? <Text style={styles.toSend}>{t('tables.toSend', { count: b.pending })}</Text> : null}
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </View>
          ) : null}

          {SECTIONS.map((group) => {
            const items = sortByLabel(
              modules.filter((m) => m.group === group),
              label,
              i18n.language,
            );
            if (items.length === 0) return null;
            return (
              <View key={group} style={styles.section}>
                <SectionHeader title={t(`more.group_${group}`)} action={t('home.seeAll')} onAction={() => open('/more')} />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} snapToInterval={MODULE_STEP} decelerationRate="fast">
                  {items.map((m) => (
                    <Pressable key={m.id} onPress={() => open(m.route)} style={({ pressed }) => [styles.moduleCard, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={label(m)}>
                      <View style={styles.moduleArt}>
                        <ModuleIcon id={m.id} size={36} color={BRAND_FROM} />
                      </View>
                      <Text style={styles.moduleText} numberOfLines={2}>
                        {label(m)}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

function SectionHeader({ title, action, onAction }: { title: string; action: string; onAction: () => void }) {
  return (
    <View style={styles.sectionHead}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Pressable onPress={onAction} hitSlop={8} accessibilityRole="button">
        <Text style={styles.seeAll}>{action} ›</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },

  backdrop: { backgroundColor: 'rgba(3, 10, 30, 0.45)' },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.card,
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.lg,
    backgroundColor: BRAND_FROM,
  },
  mark: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  markImage: { width: '58%', height: '58%' },
  panelTitle: { fontSize: 17, fontWeight: '800', color: '#fff' },
  panelSub: { fontSize: 12.5, color: 'rgba(255,255,255,0.8)', marginTop: 1 },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },

  content: { paddingTop: space.lg, gap: space.xl },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 46,
    marginHorizontal: space.lg,
    paddingHorizontal: space.lg,
    borderRadius: radius.full,
    backgroundColor: colors.page,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: { flex: 1, fontSize: font.body, color: colors.foreground, paddingVertical: 0 },

  row: { paddingHorizontal: space.lg, gap: space.md },
  shortcut: { width: 84, alignItems: 'center', gap: space.sm },
  shortcutTile: { width: 68, height: 68, borderRadius: 20, backgroundColor: '#eef3ff', alignItems: 'center', justifyContent: 'center', ...shadow.card },
  shortcutText: { fontSize: font.small, color: colors.foreground, textAlign: 'center' },

  section: { gap: space.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: colors.foreground, paddingHorizontal: space.lg },
  seeAll: { fontSize: font.small, fontWeight: '700', color: BRAND_FROM },
  muted: { fontSize: font.small, color: colors.mutedForeground, paddingHorizontal: space.lg },

  tableCard: { width: 150, padding: space.md, gap: 4, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff', ...shadow.card },
  tableTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xs },
  tableName: { flexShrink: 1, fontSize: font.title, fontWeight: '800', color: colors.foreground },
  groupChip: { fontSize: 11, fontWeight: '700', color: BRAND_FROM, backgroundColor: '#e8efff', paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, overflow: 'hidden' },
  tableTotal: { fontSize: font.title, fontWeight: '700', color: colors.foreground },
  tableMeta: { fontSize: 12, color: colors.mutedForeground },
  toSend: { alignSelf: 'flex-start', fontSize: 11, fontWeight: '700', color: colors.warning, backgroundColor: colors.warningBg, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, overflow: 'hidden' },

  moduleCard: { width: 120, gap: space.sm },
  moduleArt: { height: 96, borderRadius: 18, backgroundColor: '#eef3ff', alignItems: 'center', justifyContent: 'center' },
  moduleText: { fontSize: font.small, fontWeight: '700', color: colors.foreground },

  resultRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.lg, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  resultIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#eef3ff', alignItems: 'center', justifyContent: 'center' },
  resultText: { flex: 1, fontSize: font.body, fontWeight: '600', color: colors.foreground },
  chevron: { fontSize: 22, color: colors.mutedForeground },
});
