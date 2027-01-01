import { router, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { ChartColumnBig, Menu, Package, Percent, TrendingUp, UserRound } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bucketUnit, change, figures, previousSpan, salesBuckets, spanDays, spanFor, spanRange, type Period } from '@/lib/analytics';
import { dayText } from '@/lib/dates';
import { can } from '@/lib/line';
import { formatMoney, type CurrencyCode } from '@/lib/money';
import { useCachedLoad } from '@/lib/offline/use-cached-load';
import { busiestHours, dateQuery, hourLabel, topItems, WEEKDAYS, type HotHourRow, type Metric, type SaleLine, type SoldItem } from '@/lib/reports';
import { itemsQuery } from '@/lib/sale-items';
import { useSession } from '@/lib/session';
import { useBranch } from '@/lib/use-branch';
import { useModules } from '@/lib/use-modules';
import { bucketLong, bucketShort, shortDate } from '@/ui/analytics/format';
import { PeriodBar } from '@/ui/analytics/period-bar';
import { SalesChart } from '@/ui/analytics/sales-chart';
import { StatTile } from '@/ui/analytics/stat-tile';
import { BarList } from '@/ui/bar-list';
import { GettingStartedCard } from '@/ui/getting-started-card';
import { HomeLauncher, LauncherDrawer } from '@/ui/home-launcher';
import { ErrorState } from '@/ui/states';
import { StaleBanner, SyncBadge } from '@/ui/sync-status';
import { TabBar, TAB_BAR_SPACE } from '@/ui/tab-bar';
import { Text } from '@/ui/text';
import { colors, space } from '@/ui/theme';
import { dishTitle } from '@/lib/menu';

const BRAND_FROM = colors.brandFrom;

// The sticky header shrinks from its full size to a compact one over the first COLLAPSE px of scrolling.
const COLLAPSE = 60;
const ROW = [48, 38] as const; // logo row height: full, compact
const PERIOD_H = [36, 32] as const;
const PAD_TOP = [10, 6] as const;
const PERIOD_GAP = [12, 8] as const;
const PAD_BOTTOM = [14, 10] as const;
const MARK = [40, 32] as const;

/**
 * Home: the sales dashboard, for owners and managers (anyone who may read the dashboard).
 *
 * A sticky blue header (menu, store and staff, sync, account) with the period picker - today, 7 days,
 * 1 month, 1 year or custom dates - shrinks into a compact version of itself as the page scrolls. Under
 * it: sales, profit, items sold and margin against the previous period, the sales over the period as
 * a chart, the top products and the busiest hours. Everything else Home used to show (search,
 * shortcuts, tables in use, modules) is in the drawer the menu button opens. A role that can't see
 * sales gets that launcher as the page instead.
 */
export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const tablet = Math.min(width, height) >= 600;
  const { user, api } = useSession();
  const { currency } = useBranch();
  const modules = useModules();
  const canSales = can(user, 'dashboard', 'read') || user?.role?.role === 'OWNER';
  // the owner (or whoever may change the settings) is led through the restaurant's first setup
  const canSetUp = user?.role?.role === 'OWNER' || can(user, 'setting', 'update');
  const dashboard = modules.find((m) => m.id === 'report-dashboard');
  const money = useCallback((v: number) => formatMoney(v, currency as CurrencyCode), [currency]);

  const [drawer, setDrawer] = useState(false);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const [period, setPeriod] = useState<Period>('today');
  const [custom, setCustom] = useState(() => ({ from: dayText(new Date()), to: dayText(new Date()) }));

  // ---- data: this period and the one before it, kept on the phone for offline ----
  const { span, days, q, pq, iq } = useMemo(() => {
    const sp = spanFor(period, new Date(), custom) ?? spanFor('today')!;
    return {
      span: sp,
      days: spanDays(sp),
      q: dateQuery(spanRange(sp)),
      pq: dateQuery(spanRange(previousSpan(sp))),
      iq: itemsQuery(spanRange(sp)),
    };
  }, [period, custom]);
  const fetcher = useCallback(async () => {
    const get = async <T,>(path: string, fallback: T, needed = false) => {
      try {
        return ((await api.call<{ result?: T }>('GET', path)).result ?? fallback) as T;
      } catch (e) {
        if (needed) throw e;
        return fallback;
      }
    };
    const [sales, metrics, hours, items, prevSales, prevMetrics] = await Promise.all([
      get<SaleLine[]>(`/api/report/sale?${q}`, [], true),
      get<Metric[]>(`/api/report/metrics?${q}`, []),
      get<HotHourRow[]>(`/api/report/hot-hour?${q}`, []),
      get<SoldItem[]>(`/api/report/sale/receipt?${iq}`, []),
      get<SaleLine[]>(`/api/report/sale?${pq}`, []),
      get<Metric[]>(`/api/report/metrics?${pq}`, []),
    ]);
    return { sales, metrics, hours, items, prevSales, prevMetrics };
  }, [api, q, pq, iq]);
  const load = useCachedLoad('report', `home-dashboard:${q}`, fetcher);
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    await load.reload();
    setRefreshing(false);
  }

  // ---- sticky header that shrinks with the scroll (UI thread) ----
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  const headerFull = insets.top + PAD_TOP[0] + ROW[0] + (canSales ? PERIOD_GAP[0] + PERIOD_H[0] : 0) + PAD_BOTTOM[0];
  const size = (r: readonly [number, number]) => {
    'worklet';
    return interpolate(scrollY.value, [0, COLLAPSE], [r[0], r[1]], Extrapolation.CLAMP);
  };
  const headerStyle = useAnimatedStyle(() => ({
    paddingTop: insets.top + size(PAD_TOP),
    paddingBottom: size(PAD_BOTTOM),
    boxShadow: `0px 4px 12px rgba(11, 67, 199, ${interpolate(scrollY.value, [0, COLLAPSE], [0, 0.3], Extrapolation.CLAMP)})`,
  }));
  const rowStyle = useAnimatedStyle(() => ({ height: size(ROW) }));
  const markStyle = useAnimatedStyle(() => {
    const d = size(MARK);
    return { width: d, height: d, borderRadius: d / 2 };
  });
  const shrink = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(scrollY.value, [0, COLLAPSE], [1, 0.88], Extrapolation.CLAMP) }] }));
  const periodStyle = useAnimatedStyle(() => ({ height: size(PERIOD_H), marginTop: size(PERIOD_GAP) }));

  // ---- the dashboard ----
  const v = load.value;
  const now = v ? figures(v.sales, v.metrics) : null;
  const before = v ? figures(v.prevSales, v.prevMetrics) : null;
  const compareLabel = period === 'today' ? t('home.vsYesterday') : t('home.vsPrevious', { days });
  const delta = (a?: number, b?: number) => (a == null || b == null ? null : change(a, b));
  const noCompare = v ? t('home.noCompare') : undefined;
  const buckets = v ? salesBuckets(span, v.sales, v.hours) : [];
  const unit = bucketUnit(span);
  const best = v ? busiestHours(v.hours) : [];
  const top = v ? topItems(v.items, 'amount', 5) : [];
  const periodText = days === 1 ? shortDate(span.from, i18n.language, true) : `${shortDate(span.from, i18n.language)} – ${shortDate(span.to, i18n.language, true)}`;

  const stats = [
    <StatTile
      key="sales"
      label={t('reports.sales')}
      value={now ? money(now.sales) : '…'}
      icon={<TrendingUp size={16} color={BRAND_FROM} strokeWidth={2.2} />}
      delta={delta(now?.sales, before?.sales)}
      compareLabel={compareLabel}
      note={noCompare}
    />,
    <StatTile
      key="profit"
      label={t('reports.profit')}
      value={now ? money(now.profit) : '…'}
      icon={<ChartColumnBig size={16} color={BRAND_FROM} strokeWidth={2.2} />}
      delta={delta(now?.profit, before?.profit)}
      compareLabel={compareLabel}
      note={noCompare}
    />,
    <StatTile
      key="items"
      label={t('reports.items')}
      value={now ? String(now.items) : '…'}
      icon={<Package size={16} color={BRAND_FROM} strokeWidth={2.2} />}
      delta={delta(now?.items, before?.items)}
      compareLabel={compareLabel}
      note={noCompare}
    />,
    <StatTile
      key="margin"
      label={t('home.margin')}
      value={now ? `${Math.round(now.margin * 100)}%` : '…'}
      icon={<Percent size={16} color={BRAND_FROM} strokeWidth={2.2} />}
      note={before && before.sales > 0 ? `${compareLabel}: ${Math.round(before.margin * 100)}%` : undefined}
    />,
  ];

  const body = !v ? (
    load.error && !load.loading ? (
      <ErrorState error={load.error} onRetry={() => void load.reload()} />
    ) : (
      <View style={styles.loading}>
        <Text style={styles.muted}>{t('common.loading')}</Text>
      </View>
    )
  ) : (
    // refetching keeps the last numbers on screen, a little faded, instead of a blank page
    <View style={[styles.stack, load.loading && !refreshing && styles.refetching]}>
      {tablet ? (
        <View style={styles.statRow}>{stats}</View>
      ) : (
        <>
          <View style={styles.statRow}>{stats.slice(0, 2)}</View>
          <View style={styles.statRow}>{stats.slice(2)}</View>
        </>
      )}

      <View style={styles.card}>
        <View style={styles.cardHead}>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>{t('home.salesTrend')}</Text>
            <Text style={styles.cardSub}>{periodText}</Text>
          </View>
          {dashboard ? (
            <Pressable onPress={() => router.push(dashboard.route as Href)} hitSlop={8} accessibilityRole="button">
              <Text style={styles.link}>{t('home.viewDashboard')} ›</Text>
            </Pressable>
          ) : null}
        </View>
        <SalesChart
          key={q}
          buckets={buckets}
          height={tablet ? 240 : 190}
          format={money}
          shortLabel={(b) => bucketShort(b, i18n.language, days)}
          longLabel={(b) => bucketLong(b, i18n.language)}
          hint={buckets.some((b) => b.amount > 0) ? t('home.tapColumn') : t('reports.empty')}
        />
      </View>

      <View style={tablet ? styles.statRow : styles.stack}>
        <View style={[styles.card, tablet && styles.flex]}>
          <Text style={styles.cardTitle}>{t('home.topProducts')}</Text>
          {top.length > 0 ? (
            <BarList
              rows={top.map((it) => ({ label: dishTitle(it.description), value: Number(it.total_amount) || 0, note: t('home.soldQty', { count: Math.round(Number(it.qty) || 0) }) }))}
              format={money}
            />
          ) : (
            <Text style={styles.muted}>{t('reports.empty')}</Text>
          )}
        </View>
        <View style={[styles.card, tablet && styles.flex]}>
          <Text style={styles.cardTitle}>{t('reports.busiest')}</Text>
          {best.length > 0 ? (
            <BarList
              tone="warning"
              rows={best.map((h) => ({
                label: unit === 'hour' ? hourLabel(h.hore_of_week) : `${t(`reports.day_${WEEKDAYS[h.week_of_day] ?? 'mon'}`)} ${hourLabel(h.hore_of_week)}`,
                value: Number(h.total_amount) || 0,
                note: t('reports.itemsCount', { count: Math.round(Number(h.total_qty) || 0) }),
              }))}
              format={money}
            />
          ) : (
            <Text style={styles.muted}>{t('reports.empty')}</Text>
          )}
        </View>
      </View>
    </View>
  );

  return (
    <View style={styles.page}>
      <StatusBar style="light" />
      {/* blue behind the top, so pulling down past the header shows blue, not a gap */}
      <View style={styles.overscroll} pointerEvents="none" />

      {canSales ? (
        <Animated.ScrollView
          style={styles.flex}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: headerFull + space.lg,
              paddingBottom: TAB_BAR_SPACE + insets.bottom + space.xl,
              paddingLeft: insets.left + space.lg,
              paddingRight: insets.right + space.lg,
            },
          ]}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[BRAND_FROM]} progressBackgroundColor="#fff" progressViewOffset={headerFull} />
          }
        >
          {load.staleAt !== false ? <StaleBanner savedAt={load.staleAt} /> : null}
          {canSetUp ? <GettingStartedCard /> : null}
          {body}
        </Animated.ScrollView>
      ) : (
        <View style={[styles.flex, styles.launcherPage, { paddingTop: headerFull }]}>
          <HomeLauncher bottomSpace={TAB_BAR_SPACE + insets.bottom + space.xl} />
        </View>
      )}

      {/* sticky header: shrinks into a compact version of itself as the page scrolls */}
      <Animated.View style={[styles.header, { paddingLeft: insets.left + space.lg, paddingRight: insets.right + space.lg }, headerStyle]}>
        <Animated.View style={[styles.topRow, rowStyle]}>
          {canSales ? (
            <Pressable
              onPress={() => setDrawer(true)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('home.menu')}
              style={({ pressed }) => [styles.menuButton, pressed && styles.pressed]}
            >
              <Menu size={22} color="#fff" strokeWidth={2.4} />
            </Pressable>
          ) : null}
          <Animated.View style={[styles.mark, markStyle]}>
            <Image source={require('../../assets/brand/bongit-mark-white-icon.png')} style={styles.markImage} resizeMode="contain" accessibilityLabel="BongIT" />
          </Animated.View>
          <Animated.View style={[styles.flex, styles.fromLeft, shrink]}>
            <Text style={styles.storeName} numberOfLines={1}>
              {user?.warehouse?.name ?? t('common.appName')}
            </Text>
            <Text style={styles.staff} numberOfLines={1}>
              {[user?.fullname || user?.username, user?.role?.role].filter(Boolean).join(' · ')}
            </Text>
          </Animated.View>
          <Animated.View style={[styles.headerActions, styles.fromRight, shrink]}>
            <SyncBadge />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('home.tabAccount')}
              onPress={() => router.push('/account' as Href)}
              style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}
            >
              <UserRound size={20} color={BRAND_FROM} strokeWidth={2.2} />
            </Pressable>
          </Animated.View>
        </Animated.View>

        {canSales ? (
          <Animated.View style={periodStyle}>
            <PeriodBar
              period={period}
              custom={custom}
              onChange={(p, c) => {
                if (c) setCustom(c);
                setPeriod(p);
              }}
            />
          </Animated.View>
        ) : null}
      </Animated.View>

      <TabBar current="home" />
      <LauncherDrawer visible={drawer} onClose={closeDrawer} />
    </View>
  );
}

const CARD_SHADOW = '0px 1px 3px rgba(16, 24, 40, 0.06), 0px 1px 2px rgba(16, 24, 40, 0.04)';

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  overscroll: { position: 'absolute', top: 0, left: 0, right: 0, height: '40%', backgroundColor: BRAND_FROM },
  launcherPage: { backgroundColor: colors.card },

  header: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: BRAND_FROM },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  menuButton: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  mark: { backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  markImage: { width: '58%', height: '58%' },
  storeName: { fontSize: 17, fontWeight: '800', color: '#fff' },
  staff: { fontSize: 12.5, color: 'rgba(255,255,255,0.8)', marginTop: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  roundButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  fromLeft: { transformOrigin: 'left center' },
  fromRight: { transformOrigin: 'right center' },

  // grey page under the header (the blue overscroll shows only when pulling past the top)
  content: { flexGrow: 1, backgroundColor: colors.page, gap: space.lg },
  stack: { gap: space.lg },
  refetching: { opacity: 0.55 },
  statRow: { flexDirection: 'row', gap: space.md },
  loading: { paddingVertical: 48, alignItems: 'center' },

  card: { backgroundColor: '#fff', borderRadius: 18, padding: 16, gap: 12, boxShadow: CARD_SHADOW },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  cardTitle: { fontSize: 16, fontWeight: '800', color: colors.foreground },
  cardSub: { fontSize: 12.5, color: colors.mutedForeground, marginTop: 2 },
  link: { fontSize: 13, fontWeight: '700', color: BRAND_FROM },
  muted: { fontSize: 13, color: colors.mutedForeground },
});
