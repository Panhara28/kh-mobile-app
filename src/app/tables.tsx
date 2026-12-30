import * as Crypto from 'expo-crypto';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QrCode, Users } from 'lucide-react-native';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { Text } from '@/ui/text';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, type RestaurantTable } from '@/lib/api';
import { formatMoney, type CurrencyCode } from '@/lib/money';
import { applyOutbox } from '@/lib/offline/overlay';
import { useOffline } from '@/lib/offline/provider';
import { can } from '@/lib/line';
import { orderCounts } from '@/lib/order';
import { useSession } from '@/lib/session';
import { invoiceLink, tableMenuLink } from '@/lib/qr';
import { groupSeat, lowestFreeTag, openGroups, seatId, showTag, splitSeat, usedTags, waitingSeats } from '@/lib/table-groups';
import { useBranch } from '@/lib/use-branch';
import { useShift } from '@/lib/use-shift';
import { BrandMark } from '@/ui/brand-mark';
import { QrSheet } from '@/ui/qr-sheet';
import { SeatGroupSheet } from '@/ui/seat-group-sheet';
import { TableGroupsSheet } from '@/ui/table-groups-sheet';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';
import { StaleBanner, SyncBadge } from '@/ui/sync-status';
import { HeaderBar } from '@/ui/screen-header';
import { TabBar, TAB_BAR_SPACE } from '@/ui/tab-bar';
import { colors, font, radius, shadow, space } from '@/ui/theme';

const REFRESH_MS = 15_000;

/** Staff home: the branch's tables with their status and open order. */
export default function TablesScreen() {
  const { t } = useTranslation();
  const { api, user } = useSession();
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<'all' | 'free' | 'busy'>('all');
  const { data, state } = useOffline();
  const { currency, tableMode, tagCount, warehouseId } = useBranch();
  const tagMode = tableMode === 'TAG';
  /** "Table + Tag" style: the table whose groups are listed. */
  const [groupsOf, setGroupsOf] = useState<string | null>(null);
  const [saved, setSaved] = useState<RestaurantTable[] | null>(null);
  /** When the list on screen was saved, if kh-pos couldn't be reached. */
  const [staleAt, setStaleAt] = useState<number | null | false>(false);
  const [error, setError] = useState<unknown>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** The QR code on screen: a table's menu link or an open order's invoice link. */
  const [qr, setQr] = useState<{ title: string; subtitle?: string; link: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await data.tables();
      setSaved(r.data);
      setStaleAt(r.stale ? r.savedAt : false);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [data]);

  // Changes waiting to be sent are shown on their tables (an offline order looks like any other).
  const tables = useMemo(() => (saved ? saved.map((t) => applyOutbox(t, state.commands)) : null), [saved, state.commands]);

  /**
   * "Table + Tag" style: each table's groups as seats (lib/table-groups.ts), the open ones from kh-pos plus
   * groups started on this phone that kh-pos hasn't received yet, with their waiting changes applied.
   */
  const groups = useMemo(() => {
    const m = new Map<string, RestaurantTable[]>();
    if (!tagMode || !saved) return m;
    const waiting = state.commands.filter((c) => c.status === 'pending').map((c) => c.tableId);
    for (const t of saved) {
      const ids = new Set([...openGroups(t).map((o) => o.orderId), ...waitingSeats(t.id, waiting).map((id) => splitSeat(id).orderId!)]);
      const seats = [...ids].map((orderId) => applyOutbox(groupSeat(t, orderId), state.commands)).filter((g) => g.order);
      seats.sort((a, b) => String(a.order?.tagNo ?? '~').localeCompare(String(b.order?.tagNo ?? '~')));
      m.set(t.id, seats);
    }
    return m;
  }, [tagMode, saved, state.commands]);

  /** Like the web: a table left "cleaning" after its guests paid is tapped once it is clean, and is free again. */
  async function markClean(table: RestaurantTable) {
    setSaved((list) => list?.map((x) => (x.id === table.id ? { ...x, status: 'available' } : x)) ?? list);
    try {
      await api.setTableStatus(table.id, 'available');
    } catch (e) {
      Alert.alert(t('tables.cleanFailed'), e instanceof Error ? e.message : undefined);
    }
    await load();
  }

  function openTable(table: RestaurantTable) {
    if (needsShift) {
      askForShift();
      return;
    }
    const seated = tagMode ? (groups.get(table.id) ?? []).length > 0 : !!table.order;
    if (table.status === 'cleaning' && !seated) {
      void markClean(table);
      return;
    }
    if (!tagMode) {
      router.push({ pathname: '/table/[id]', params: { id: table.id } });
      return;
    }
    if ((groups.get(table.id) ?? []).length === 0) newGroup(table.id);
    else setGroupsOf(table.id);
  }

  /** "Table + Tag" style: the table a new group is being seated at (the Seat a group sheet is open). */
  const [seatingAt, setSeatingAt] = useState<string | null>(null);
  const [seating, setSeating] = useState(false);

  /** Like the web: a new group is seated first (its tag and guests), then the order is taken. */
  function newGroup(tableId: string) {
    setGroupsOf(null);
    setSeatingAt(tableId);
  }

  /** Opens the group's order with its tag at once (the web "Seat a group"), then goes to the order. */
  async function seatGroup(tableId: string, tag: string, guests: number) {
    const orderId = Crypto.randomUUID();
    setSeating(true);
    try {
      const info = await api.posInfo(warehouseId);
      const invoiceNo = await api.nextInvoiceNumber();
      await api.call('POST', '/api/pos/order', {
        orderId,
        warehouseId,
        slotId: info.posSlotId,
        customerId: info.posCustomerId,
        invoiceNo,
        tableNumber: tableId,
        tagNo: tag,
        customer: guests,
        items: [],
      });
      setSeatingAt(null);
      await load();
      router.push({ pathname: '/table/[id]', params: { id: seatId(tableId, orderId) } });
    } catch (e) {
      if (e instanceof ApiError && e.kind === 'network') {
        // kh-pos can't be reached: the group's order (with the next free tag) is opened with its first dish, sent later
        setSeatingAt(null);
        router.push({ pathname: '/table/[id]', params: { id: seatId(tableId, orderId) } });
      } else Alert.alert(t('seatGroup.failed'), e instanceof Error ? e.message : undefined);
    } finally {
      setSeating(false);
    }
  }


  // Reload whenever the screen is shown, and keep it fresh while it stays open
  // (other staff and the web POS change tables too).
  // It also reloads after changes were sent to kh-pos and when kh-pos is back.
  const { syncVersion, online } = state;
  // whoever takes payment needs an open shift: said here, before the guests are served, not only at checkout
  const { shift, loaded: shiftLoaded, reload: reloadShift } = useShift();
  const needsShift = shiftLoaded && !shift && can(user, 'shift', 'create');
  /** No shift open: orders are taken and paid in a shift, so it is opened first. */
  const askForShift = useCallback(() => {
    Alert.alert(t('checkout.openShift'), t('tables.noShift'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('checkout.openShift'), onPress: () => router.push('/shift') },
    ]);
  }, [t]);
  // asked once each time Tables is opened (the bottom tab), as soon as it is known that no shift is open
  const [focused, setFocused] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    if (!focused || !needsShift || asked.current) return;
    asked.current = true;
    askForShift();
  }, [focused, needsShift, askForShift]);
  useFocusEffect(
    useCallback(() => {
      asked.current = false;
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useFocusEffect(
    useCallback(() => {
      void load();
      void reloadShift();
      const h = setInterval(() => void load(), REFRESH_MS);
      return () => clearInterval(h);
    // syncVersion and online are triggers: reload when changes were sent or kh-pos came back
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load, syncVersion, online]),
  );

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  /** Like the web table menu: "Qr Code" for the table, and "Gen Invoice QR" when it has an open order. */
  function showQr(table: RestaurantTable) {
    // customers open these links in their own browser: there is no web page without a kh-pos server
    if (api.onPhone) {
      Alert.alert(t('phone.noWebPages'));
      return;
    }
    const branch = user?.currentWarehouseId;
    const tableQr = () => setQr({ title: t('qr.tableTitle'), subtitle: table.table_name, link: tableMenuLink(api.baseUrl, branch, table.id) });
    // with tags, a table holds several bills: only the table's menu QR here
    const orderId = !tagMode && table.order && !table.order.localOnly ? table.order.orderId : null;
    if (!orderId) {
      tableQr();
      return;
    }
    Alert.alert(table.table_name, undefined, [
      { text: t('qr.tableTitle'), onPress: tableQr },
      {
        text: t('qr.invoiceTitle'),
        onPress: () => setQr({ title: `${t('qr.invoiceTitle')}${table.order?.invoiceNo ? ` (#${table.order.invoiceNo})` : ''}`, subtitle: t('qr.tableName', { name: table.table_name }), link: invoiceLink(api.baseUrl, branch, orderId) }),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  }

  /** In use: has an open order (or a group), or kh-pos marks it taken. */
  const inUse = (tb: RestaurantTable) => (tagMode ? (groups.get(tb.id) ?? []).length > 0 : !!tb.order || tb.status === 'order_taken');
  const busyCount = tables ? tables.filter(inUse).length : 0;
  const freeCount = tables ? tables.length - busyCount : 0;
  const shown = tables ? tables.filter((tb) => (filter === 'all' ? true : filter === 'busy' ? inUse(tb) : !inUse(tb))) : null;
  const filters: { id: typeof filter; label: string; count: number }[] = [
    { id: 'all', label: t('tables.filterAll'), count: tables?.length ?? 0 },
    { id: 'free', label: t('tableStatus.available'), count: freeCount },
    { id: 'busy', label: t('tables.inUse'), count: busyCount },
  ];

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <HeaderBar>
        <View style={styles.topRow}>
          <BrandMark size={36} />
          <View style={styles.headerText}>
            <Text style={styles.branch} numberOfLines={1}>
              {user?.warehouse?.name ?? t('common.appName')}
            </Text>
            <Text style={styles.staff} numberOfLines={1}>
              {[user?.fullname || user?.username, user?.role?.role].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <SyncBadge />
        </View>
        <Text style={styles.title}>{t('tables.title')}</Text>
        <Text style={styles.summary}>{t('tables.summary', { busy: busyCount, free: freeCount })}</Text>
        <View style={styles.filters}>
          {filters.map((f) => {
            const active = f.id === filter;
            return (
              <Pressable key={f.id} onPress={() => setFilter(f.id)} accessibilityRole="button" accessibilityState={{ selected: active }} style={[styles.filter, active && styles.filterActive]}>
                <Text style={[styles.filterText, active && styles.filterTextActive]}>
                  {f.label} · {f.count}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </HeaderBar>
      {staleAt !== false ? <StaleBanner savedAt={staleAt} /> : null}

      {shown === null ? (
        error ? (
          <ErrorState error={error} onRetry={() => void load()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(x) => x.id}
          numColumns={2}
          columnWrapperStyle={styles.row}
          contentContainerStyle={[shown.length ? styles.grid : styles.gridEmpty, { paddingBottom: TAB_BAR_SPACE + insets.bottom + space.lg }]}
          renderItem={({ item }) => (
            <TableCard
              tagCount={tagCount}
              table={item}
              groups={tagMode ? (groups.get(item.id) ?? []) : undefined}
              currency={currency}
              onPress={() => openTable(item)}
              onQr={() => showQr(item)}
            />
          )}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
          ListEmptyComponent={<EmptyState title={t('tables.empty')} />}
        />
      )}
      {groupsOf && tables?.find((x) => x.id === groupsOf) ? (
        <TableGroupsSheet
          table={tables.find((x) => x.id === groupsOf)!}
          tagCount={tagCount}
          groups={groups.get(groupsOf) ?? []}
          currency={currency}
          onOpen={(id) => {
            setGroupsOf(null);
            router.push({ pathname: '/table/[id]', params: { id } });
          }}
          onNewGroup={() => newGroup(groupsOf)}
          onClose={() => setGroupsOf(null)}
        />
      ) : null}
      {qr ? <QrSheet title={qr.title} subtitle={qr.subtitle} link={qr.link} onClose={() => setQr(null)} /> : null}
      {seatingAt ? (
        <SeatGroupSheet
          tableName={saved?.find((x) => x.id === seatingAt)?.table_name ?? ''}
          suggestedTag={lowestFreeTag(usedTags(saved ?? []), tagCount)}
          tagCount={tagCount}
          usedTags={usedTags(saved ?? [])}
          busy={seating}
          onSeat={(tag, guests) => void seatGroup(seatingAt, tag, guests)}
          onClose={() => setSeatingAt(null)}
        />
      ) : null}
      <TabBar current="tables" />
    </SafeAreaView>
  );
}

const STATUS_TONE = {
  available: { bg: colors.successBg, fg: colors.success },
  order_taken: { bg: colors.brandSoft, fg: colors.brandFrom },
  cleaning: { bg: colors.warningBg, fg: colors.warning },
} as const;

function StatusPill({ text, tone }: { text: string; tone: { bg: string; fg: string } }) {
  return (
    <View style={[styles.pill, { backgroundColor: tone.bg }]}>
      <View style={[styles.dot, { backgroundColor: tone.fg }]} />
      <Text style={[styles.pillText, { color: tone.fg }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

function TableCard({
  table,
  groups,
  tagCount,
  currency,
  onPress,
  onQr,
}: {
  table: RestaurantTable;
  /** "Table + Tag" style: the groups at this table (see TablesScreen). */
  groups?: RestaurantTable[];
  tagCount: number;
  currency: CurrencyCode;
  onPress: () => void;
  onQr: () => void;
}) {
  const { t } = useTranslation();
  const orders = groups ? groups.map((g) => g.order).filter((o): o is NonNullable<typeof o> => !!o) : table.order ? [table.order] : [];
  const busy = orders.length > 0 || (!groups && table.status === 'order_taken');
  const status = groups ? (busy ? 'order_taken' : table.status === 'cleaning' ? 'cleaning' : 'available') : table.status;
  const tone = STATUS_TONE[status] ?? STATUS_TONE.available;
  const counts = orders.map((o) => orderCounts(o));
  const portions = counts.reduce((a, c) => a + c.portions, 0);
  const pending = counts.reduce((a, c) => a + c.pending, 0);
  const total = orders.reduce((a, o) => a + Number(o.totalAmount || 0), 0);
  const waiting = groups ? groups.some((g) => g.pendingSync) : !!table.pendingSync;
  const statusText = groups && orders.length > 1 ? t('tables.groups', { count: orders.length }) : t(`tableStatus.${status}`);
  const ref = groups
    ? orders.map((o) => (o.tagNo ? showTag(o.tagNo, tagCount) : '…')).join(' · ')
    : table.order
      ? table.order.localOnly
        ? t('offline.notOpened')
        : `#${table.order.invoiceNo}`
      : '';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${table.table_name}, ${statusText}`}
      style={({ pressed }) => [styles.card, busy && styles.cardBusy, pressed && styles.pressed]}
    >
      <View style={styles.cardTop}>
        <Text style={styles.tableName} numberOfLines={1}>
          {table.table_name}
        </Text>
        <StatusPill text={statusText} tone={tone} />
      </View>

      {busy ? (
        <View style={styles.orderInfo}>
          <Text style={styles.amount}>{formatMoney(total, currency)}</Text>
          <Text style={styles.meta} numberOfLines={1}>
            {[ref, t('tables.items', { count: portions })].filter(Boolean).join(' · ')}
          </Text>
          <View style={styles.badges}>
            {pending > 0 ? <Text style={[styles.badge, styles.badgeWarn]}>{t('tables.toSend', { count: pending })}</Text> : null}
            {waiting ? <Text style={[styles.badge, styles.badgeInfo]}>{t('offline.notSent')}</Text> : null}
          </View>
        </View>
      ) : status === 'cleaning' ? (
        <Text style={styles.cleanHint}>{t('tables.tapWhenClean')}</Text>
      ) : (
        <View style={styles.seats}>
          <Users size={16} color={colors.mutedForeground} />
          <Text style={styles.meta}>{table.setting_capacity ? t('tables.seats', { count: table.setting_capacity }) : '—'}</Text>
        </View>
      )}

      <View style={styles.cardBottom}>
        <Text style={styles.section} numberOfLines={1}>
          {table.section ?? ''}
        </Text>
        <Pressable onPress={onQr} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('qr.button', { name: table.table_name })} style={({ pressed }) => [styles.qrButton, pressed && styles.pressed]}>
          <QrCode size={16} color={colors.brandFrom} />
        </Pressable>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cleanHint: { fontSize: font.small, color: colors.warning, fontWeight: '600', marginTop: space.sm },
  safe: { flex: 1, backgroundColor: colors.page },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  headerText: { flex: 1, minWidth: 0 },
  branch: { fontSize: font.body, fontWeight: '800', color: '#fff' },
  staff: { fontSize: 12, color: 'rgba(255,255,255,0.8)', marginTop: 1 },
  title: { fontSize: 28, fontWeight: '800', color: '#fff', marginTop: space.md },
  summary: { fontSize: font.small, color: 'rgba(255,255,255,0.85)', marginTop: 2 },
  filters: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  filter: { paddingHorizontal: space.md, paddingVertical: 7, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.18)' },
  filterActive: { backgroundColor: '#fff' },
  filterText: { fontSize: font.small, fontWeight: '600', color: '#fff' },
  filterTextActive: { color: colors.brandFrom, fontWeight: '800' },

  grid: { padding: space.md, gap: space.md },
  gridEmpty: { flexGrow: 1, padding: space.md },
  row: { gap: space.md },
  card: {
    flex: 1,
    minHeight: 150,
    padding: space.md,
    gap: space.sm,
    borderRadius: 18,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  cardBusy: { borderColor: '#c7d7ff', borderLeftWidth: 4, borderLeftColor: colors.brandFrom, backgroundColor: '#fbfcff' },
  pressed: { opacity: 0.75 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  tableName: { flexShrink: 1, fontSize: font.title, fontWeight: '800', color: colors.foreground },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.full, flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '700' },
  orderInfo: { gap: 3 },
  amount: { fontSize: font.heading, fontWeight: '800', color: colors.foreground },
  meta: { fontSize: 12, color: colors.mutedForeground },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  badge: { fontSize: 11, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, overflow: 'hidden' },
  badgeWarn: { color: colors.warning, backgroundColor: colors.warningBg },
  badgeInfo: { color: colors.info, backgroundColor: colors.infoBg },
  seats: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', gap: space.sm },
  section: { flexShrink: 1, fontSize: 11, color: colors.mutedForeground, textTransform: 'capitalize' },
  qrButton: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
});
