/** Clearing the phone's kh-pos database in place (see erasePhoneDatabase in phone.ts). */
import type { SqlDriver } from './driver';

/** No staff member and no branch: a blank kh-pos. */
export function isBlank(d: SqlDriver): boolean {
  const count = (table: string) => Number(d.all(`SELECT COUNT(*) AS n FROM "${table}"`, [])[0]?.n ?? 0);
  return count('user') === 0 && count('warehouse') === 0;
}

/** Drops every table, view and trigger of the database (the schema is made again by migrate). */
export function emptyDatabase(d: SqlDriver): void {
  d.exec('PRAGMA foreign_keys = OFF;');
  const items = d.all("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type IN ('view', 'trigger', 'table')", []);
  for (const type of ['trigger', 'view', 'table']) {
    for (const it of items.filter((x) => x.type === type)) d.exec(`DROP ${type.toUpperCase()} IF EXISTS "${String(it.name).replace(/"/g, '""')}";`);
  }
  d.exec('PRAGMA foreign_keys = ON;');
}
