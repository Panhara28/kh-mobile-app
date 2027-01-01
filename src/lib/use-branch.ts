import { tableModeOf, type TableMode } from './table-groups';
import { useSettingsVersion } from './use-modules';
import { useEffect, useState } from 'react';
import { toCurrencyCode, type CurrencyCode } from './money';
import { useOffline } from './offline/provider';
import { useSession } from './session';
import { exchangeRateFrom } from './payment';
import { discountCapEnabled, pickSetting } from './settings';

/**
 * The staff member's branch id, its CURRENCY (USD when unset) and whether its
 * "max quantity per line" discount cap is on (affects adding the same dish again).
 */
/** The last settings read, so a screen opened later starts with them instead of flashing USD. */
const last: { warehouseId: string; currency: CurrencyCode; capEnabled: boolean; exchangeRate: number; tableMode: TableMode; tagCount: number } = {
  warehouseId: '',
  currency: 'USD',
  capEnabled: true,
  exchangeRate: exchangeRateFrom(null),
  tableMode: 'NORMAL',
  tagCount: 50,
};

export function useBranch(): { warehouseId: string; currency: CurrencyCode; capEnabled: boolean; exchangeRate: number; tableMode: TableMode; tagCount: number } {
  const { user } = useSession();
  const { data, state } = useOffline();
  const warehouseId = user?.currentWarehouseId ?? '';
  const known = last.warehouseId === warehouseId;
  const [currency, setCurrency] = useState<CurrencyCode>(known ? last.currency : 'USD');
  const [capEnabled, setCapEnabled] = useState(known ? last.capEnabled : true);
  const [exchangeRate, setExchangeRate] = useState(known ? last.exchangeRate : exchangeRateFrom(null));
  const [tableMode, setTableMode] = useState<TableMode>(known ? last.tableMode : 'NORMAL');
  const [tagCount, setTagCount] = useState(known ? last.tagCount : 50);
  const version = useSettingsVersion();

  useEffect(() => {
    if (!warehouseId) return;
    let cancelled = false;
    // Saved settings are used when kh-pos can't be reached, so the currency stays right offline.
    data
      .settings(warehouseId)
      .then(({ data: s }) => {
        if (cancelled) return;
        const tm = tableModeOf(s, warehouseId);
        Object.assign(last, {
          warehouseId,
          currency: toCurrencyCode(pickSetting(s, 'CURRENCY', warehouseId)),
          capEnabled: discountCapEnabled(pickSetting(s, 'ORDER_DISCOUNT_RULES', warehouseId)),
          exchangeRate: exchangeRateFrom(pickSetting(s, 'EXCHANGE_RATE', warehouseId)),
          tableMode: tm.mode,
          tagCount: tm.tagCount,
        });
        setCurrency(last.currency);
        setCapEnabled(last.capEnabled);
        setExchangeRate(last.exchangeRate);
        setTableMode(last.tableMode);
        setTagCount(last.tagCount);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [data, warehouseId, state.online, version]);

  return { warehouseId, currency, capEnabled, exchangeRate, tableMode, tagCount };
}
