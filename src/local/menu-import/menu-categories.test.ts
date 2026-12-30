/** A new store with no categories: the import makes the menu's categories first, once. */
import { KhPosApi } from '../../lib/api';
import { nodeDriver } from '../journey';
import { migrate } from '../migrate';
import { dispatch, localFetch } from '../server';
import type { SqlDriver } from '../driver';
import { createMenuCategories, importMenu, runMenuImport, type MenuImportDeps } from './run';
// @ts-ignore generated
import migrations from '../../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../../core/db/db';

declare const require: (m: string) => { DatabaseSync: new (path: string) => never; randomUUID: () => string };

jest.setTimeout(120_000);
let sql: SqlDriver;
let token = '';
const api = new KhPosApi('http://phone.local', () => token, localFetch as unknown as typeof fetch);
const deps = (): MenuImportDeps => ({
  sql,
  dispatch: (path, init) => dispatch(path, init),
  tx: (fn) => createDb().tx(() => fn()),
  newId: () => require('node:crypto').randomUUID(),
  now: () => '2026-12-29 10:00:00',
});

beforeEach(async () => {
  const { DatabaseSync } = require('node:sqlite');
  sql = nodeDriver(new DatabaseSync(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  await api.call('POST', '/api/user/first-user', { ownerName: 'Owner', warehouseName: 'Restaurant', address: 'PP', phoneNumber: '012345678', userName: 'owner', password: '123123' });
  token = await api.login('owner', '123123');
});

it('one button on a new store: the plan shows 107 to add, then the categories and dishes are made together', async () => {
  const dry = await runMenuImport(deps(), { dryRun: true, authorization: `Bearer ${token}`, warehouseId: null });
  expect(dry.plan.missing).toHaveLength(12);
  expect(dry.plan.add).toHaveLength(107);
  const r = await importMenu(deps(), { authorization: `Bearer ${token}`, warehouseId: null });
  expect(r.made).toEqual({ parents: 3, subs: 12 });
  expect(r.plan.add).toHaveLength(107);
  expect(sql.all('SELECT COUNT(*) AS n FROM product WHERE deleted_at IS NULL', [])[0]).toEqual({ n: 107 });
  const again = await importMenu(deps(), { authorization: `Bearer ${token}`, warehouseId: null });
  expect(again.made).toEqual({ parents: 0, subs: 0 });
  expect(again.plan.add).toEqual([]);
});

it('makes the 3 parents and 12 sub-categories, then every dish finds its place; again makes nothing', async () => {
  const before = await runMenuImport(deps(), { dryRun: true, authorization: `Bearer ${token}`, warehouseId: null });
  expect(before.plan.missing).toHaveLength(12);
  expect(before.plan.categories.every((c) => c.why === 'noParent')).toBe(true);

  expect(await createMenuCategories(deps(), { authorization: `Bearer ${token}` })).toEqual({ parents: 3, subs: 12 });
  const rows = sql.all('SELECT c.title, p.title AS parent, c.sort_order FROM product_category c LEFT JOIN product_category p ON p.id = c.parent_id ORDER BY p.title, c.sort_order', []);
  expect(rows).toHaveLength(15);
  expect(rows).toContainEqual({ title: 'គុយទាវ', parent: 'អាហារពេលព្រឹក', sort_order: 1 });
  expect(rows).toContainEqual({ title: 'ភេសជ្ជៈ', parent: null, sort_order: 3 });

  const after = await runMenuImport(deps(), { dryRun: true, authorization: `Bearer ${token}`, warehouseId: null });
  expect(after.plan.missing).toEqual([]);
  expect(after.plan.add).toHaveLength(107);

  expect(await createMenuCategories(deps(), { authorization: `Bearer ${token}` })).toEqual({ parents: 0, subs: 0 });
});
