import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { nextStartStep, setupProgress, startSteps, type StartFacts } from './getting-started';
import { useOffline } from './offline/provider';
import { listQuery } from './product-list';
import { useSession } from './session';
import { receiptOf } from './shift';
import { openGroups } from './table-groups';
import { useShift } from './use-shift';

const UNKNOWN: StartFacts = { setupComplete: null, categories: null, products: null, tables: null, paymentMethods: null, staff: null, shiftOpen: null, tablesInUse: null, shiftOrders: null };

/** A count, or null when it could not be read (offline with no saved copy). */
async function countOf(read: () => Promise<number>): Promise<number | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

/**
 * The "Get started" checklist with what the store has now. Reads again whenever the screen is shown, after
 * waiting changes were sent and when kh-pos comes back, so a step ticks itself as soon as it is done.
 */
export function useGettingStarted() {
  const { api, user } = useSession();
  const { data, state } = useOffline();
  const { shift, loaded: shiftLoaded, reload: reloadShift } = useShift();
  const warehouseId = user?.currentWarehouseId ?? '';
  const [facts, setFacts] = useState<Omit<StartFacts, 'shiftOpen' | 'shiftOrders'>>(UNKNOWN);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const products = listQuery({ text: '', barcode: '', supplierId: '', categoryId: '', limit: 1, offset: 0 });
    const [setupComplete, categories, productCount, tables, paymentMethods, staff] = await Promise.all([
      // the store setup needs kh-pos itself (unknown offline)
      api.call<{ result?: { complete?: boolean } }>('GET', '/api/setup').then(
        (r) => (typeof r.result?.complete === 'boolean' ? r.result.complete : null),
        () => null,
      ),
      // every category, as the Categories screen lists them (the menu's list leaves out those with nothing for sale yet)
      countOf(async () => Number((await data.cachedRead('categories-count', warehouseId, async () => (await api.call<{ result: { total: number } }>('GET', '/api/category?limit=1&offset=0')).result)).data.total) || 0),
      countOf(async () => Number((await data.cachedRead('products', products, async () => (await api.call<{ result: { data: unknown[]; total: number } }>('GET', `/api/product-v2?${products}`)).result)).data.total) || 0),
      data.tables().then(
        (r) => r.data,
        () => null,
      ),
      countOf(async () => (await data.paymentMethods()).data.length),
      countOf(async () => Number((await data.cachedRead('users-count', '', async () => (await api.call<{ result: { total: number } }>('GET', '/api/user?limit=1&offset=0')).result)).data.total) || 0),
      reloadShift(),
    ]);
    setFacts({
      setupComplete,
      categories,
      products: productCount,
      tables: tables ? tables.length : null,
      paymentMethods,
      staff,
      tablesInUse: tables ? tables.filter((t) => openGroups(t).length > 0).length : null,
    });
    setLoading(false);
  }, [api, data, warehouseId, reloadShift]);

  const { online, syncVersion } = state;
  useFocusEffect(
    useCallback(() => {
      void reload();
      // online and syncVersion are triggers: read again when kh-pos came back or changes were sent
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reload, online, syncVersion]),
  );

  return useMemo(() => {
    const all: StartFacts = {
      ...facts,
      shiftOpen: shiftLoaded ? shift?.status === 'OPEN' : null,
      shiftOrders: shiftLoaded ? (shift?.status === 'OPEN' ? (receiptOf(shift)?.orders ?? 0) : 0) : null,
    };
    const steps = startSteps(all);
    return { steps, progress: setupProgress(steps), next: nextStartStep(steps), loading: loading || !shiftLoaded, reload };
  }, [facts, shift, shiftLoaded, loading, reload]);
}
