import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';

/** How many dishes a row of the menu shows: 4 (more at a glance, the default) or 2 (bigger pictures). */
export type MenuColumns = 2 | 4;

const KEY = 'khpos_menu_columns';
let current: MenuColumns = 4;
let loaded: Promise<void> | null = null;
const listeners = new Set<(c: MenuColumns) => void>();

/** The saved value as a column count (anything else is the default, 4). */
export const toColumns = (v: string | null | undefined): MenuColumns => (v === '2' ? 2 : 4);

function load(): Promise<void> {
  loaded ??= SecureStore.getItemAsync(KEY).then(
    (v) => {
      current = toColumns(v);
      listeners.forEach((l) => l(current));
    },
    () => undefined,
  );
  return loaded;
}

/** The menu's items per row, kept on this phone; every menu on screen follows a change at once. */
export function useMenuColumns(): [MenuColumns, (c: MenuColumns) => void] {
  const [cols, setCols] = useState<MenuColumns>(current);
  useEffect(() => {
    listeners.add(setCols);
    void load();
    return () => {
      listeners.delete(setCols);
    };
  }, []);
  const choose = (c: MenuColumns) => {
    current = c;
    listeners.forEach((l) => l(c));
    SecureStore.setItemAsync(KEY, String(c)).catch(() => undefined);
  };
  return [cols, choose];
}

/** The items with empty places added to fill the last row, so a lone last dish keeps its size. */
export function fillRows<T>(items: T[], columns: number): (T | null)[] {
  const missing = (columns - (items.length % columns)) % columns;
  return [...items, ...Array<null>(missing).fill(null)];
}
