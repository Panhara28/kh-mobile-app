/**
 * The restaurant menu import on a real kh-pos database (the code the phone runs): a new store with the parent and
 * sub-categories set up, then the plan, the import, and the import again.
 */
import { KhPosApi } from '../../lib/api';
import { nodeDriver } from '../journey';
import { migrate } from '../migrate';
import { dispatch, localFetch } from '../server';
import type { SqlDriver } from '../driver';
import { RESTAURANT_MENU } from './dishes';
import { perSubCategory } from './plan';
import { MissingCategoriesError, runMenuImport, type MenuImportDeps } from './run';
// @ts-ignore generated
import migrations from '../../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../../core/db/db';

declare const require: (m: string) => { DatabaseSync: new (path: string) => never; randomUUID: () => string };

jest.setTimeout(120_000);
let sql: SqlDriver;
let token = '';
let warehouseId = '';
const api = new KhPosApi('http://phone.local', () => token, localFetch as unknown as typeof fetch);
const deps = (): MenuImportDeps => ({
  sql,
  dispatch: (path, init) => dispatch(path, init),
  tx: (fn) => createDb().tx(() => fn()),
  newId: () => require('node:crypto').randomUUID(),
  now: () => '2026-12-29 10:00:00',
});
const run = (dryRun: boolean, dishes = RESTAURANT_MENU) => runMenuImport(deps(), { dryRun, authorization: `Bearer ${token}`, warehouseId, dishes });
const count = (q: string, args: unknown[] = []) => Number(sql.all(q, args)[0]?.n ?? 0);

const TREE: Record<string, string[]> = {
  'អាហារពេលព្រឹក': ['គុយទាវ', 'មី', 'បាយ', 'នំប៉័ង'],
  'អាហារថ្ងៃត្រង់ និងពេលល្ងាច': ['គ្រឿងសមុទ្រ', 'ត្រី', 'សាច់គោ', 'សាច់ជ្រូក', 'មាន់', 'បន្លែ និងពងទា', 'សម្ល', 'បាយ និងមីឆា'],
  'ភេសជ្ជៈ': [],
};

beforeAll(async () => {
  const { DatabaseSync } = require('node:sqlite');
  sql = nodeDriver(new DatabaseSync(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  await api.call('POST', '/api/user/first-user', { ownerName: 'Owner', warehouseName: 'Restaurant', address: 'PP', phoneNumber: '012345678', userName: 'owner', password: '123123' });
  token = await api.login('owner', '123123');
  warehouseId = (await api.me()).currentWarehouseId!;
  const create = async (title: string, parentId: string | null) =>
    (await api.call<{ result: { id: string } }>('POST', '/api/category', { title, imageUrl: null, parentId, printerId: null })).result.id;
  // a restaurant's first-time setup turns "only in stock" off (core/classes/setup.ts): dishes have no stock
  sql.run("UPDATE setting SET value = json_set(value, '$.onlyInStock', json('false')) WHERE option = 'PRODUCT_MENU'", []);
  for (const [parent, subs] of Object.entries(TREE)) {
    const id = await create(parent, null);
    for (const s of subs) await create(s, id);
  }
});

describe('restaurant menu import', () => {
  it('has the 107 dishes the owner sent', () => {
    expect(RESTAURANT_MENU).toHaveLength(107);
    expect(RESTAURANT_MENU.filter((d) => d.status === 'OK')).toHaveLength(53);
    expect(RESTAURANT_MENU.filter((d) => d.status === 'CHECK')).toHaveLength(17);
    expect(RESTAURANT_MENU.filter((d) => d.status === 'PRICE')).toHaveLength(37);
  });

  it('stops before writing anything when a sub-category is missing', async () => {
    const odd = [{ ...RESTAURANT_MENU[0]!, sub: 'No such' }];
    const { plan } = await run(true, odd);
    expect(plan.missing).toEqual([{ parent: 'អាហារពេលព្រឹក', sub: 'No such' }]);
    expect(plan.categories[0]!.why).toBe('noCategory');
    // a sub-category of that name with no parent set says so
    const flat = [{ ...RESTAURANT_MENU[0]!, parent: 'ភេសជ្ជៈ' }];
    expect((await run(true, flat)).plan.categories[0]!.why).toBe('parentNotSet');
    expect((await run(true, [{ ...RESTAURANT_MENU[0]!, parent: 'Nope', sub: 'Nope' }])).plan.categories[0]!.why).toBe('noParent');
    await expect(run(false, odd)).rejects.toBeInstanceOf(MissingCategoriesError);
    expect(count('SELECT count(*) AS n FROM product')).toBe(0);
  });

  it('saves nothing at all when one dish fails', async () => {
    const bad = [RESTAURANT_MENU[0]!, RESTAURANT_MENU[1]!];
    const { plan } = await run(true, bad);
    expect(plan.add).toHaveLength(2);
    // the second dish is refused by kh-pos (a cost below 0), after the first one was written
    const failing = { ...deps(), dispatch: async (path: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      const body = JSON.parse(init.body);
      if (body.productVariants[0].barcode === RESTAURANT_MENU[1]!.code) body.productVariants[0].purchasedCost = -1; // refused by kh-pos's schema
      return dispatch(path, { ...init, body: JSON.stringify(body) });
    } };
    await expect(runMenuImport(failing, { dryRun: false, authorization: `Bearer ${token}`, warehouseId, dishes: bad })).rejects.toThrow(RESTAURANT_MENU[1]!.code);
    expect(count('SELECT count(*) AS n FROM product')).toBe(0); // the first dish was rolled back too
  });

  it('plans all 107 under the right sub-categories, then imports them', async () => {
    const dry = await run(true);
    expect(dry).toMatchObject({ onlyForSale: true, onlyInStock: false });
    expect(dry.plan.missing).toEqual([]);
    expect(dry.plan.add).toHaveLength(107);
    expect(dry.plan.skip).toEqual([]);
    expect(perSubCategory(dry.plan.add).map((r) => `${r.sub}:${r.count}`)).toEqual([
      'គុយទាវ:14', 'មី:26', 'បាយ:4', 'នំប៉័ង:1', 'គ្រឿងសមុទ្រ:11', 'ត្រី:6', 'សាច់គោ:6', 'សាច់ជ្រូក:2', 'មាន់:3', 'បន្លែ និងពងទា:5', 'សម្ល:12', 'បាយ និងមីឆា:17',
    ]);
    expect(count('SELECT count(*) AS n FROM product')).toBe(0); // the plan writes nothing

    const done = await run(false);
    expect(done.applied).toBe(true);
    expect(count('SELECT count(*) AS n FROM product WHERE deleted_at IS NULL')).toBe(107);
    expect(count('SELECT count(*) AS n FROM product WHERE is_for_sale = 1')).toBe(53);
    expect(count('SELECT count(*) AS n FROM product WHERE is_for_sale = 0')).toBe(54);
  });

  it('keeps the code, Khmer and English names, riel price and category of each dish', () => {
    const row = (code: string) =>
      sql.all(
        `SELECT p.title, p.description, p.is_for_sale, v.price, c.title AS sub FROM product_variant v JOIN product p ON p.id = v.product_id
         JOIN product_categories pc ON pc.product_id = p.id JOIN product_category c ON c.id = pc.category_id WHERE v.barcode = ?`,
        [code],
      );
    expect(row('KT01')).toEqual([{ title: 'គុយទាវសាច់ជ្រូក', description: 'Noodle soup, pork', is_for_sale: 1, price: 10000, sub: 'គុយទាវ' }]);
    expect(row('KT03')[0]).toMatchObject({ is_for_sale: 0, price: 10000 }); // CHECK: hidden, price kept
    expect(row('KT09')[0]).toMatchObject({ is_for_sale: 0, price: null }); // PRICE: hidden, no price (never 0)
    expect(row('FS04')[0]).toMatchObject({ is_for_sale: 0, price: null });
    expect(row('MC01')).toHaveLength(1); // [+Lunch] dishes stay in the one category they are listed under
    expect(row('BR02')[0]!.title).toBe('បាយសាច់ជ្រូក + ពងទា');
  });

  it('the order screen shows only the dishes on sale', async () => {
    const menu = await api.menu({ warehouse: warehouseId, search: '', limit: 100, offset: 0 });
    const shown = (km: string) => menu.some((m) => m.productTitle.startsWith(km));
    expect(shown('គុយទាវសាច់ជ្រូក')).toBe(true); // KT01, OK
    expect(shown('គុយទាវឆ្អឹងជំនី')).toBe(false); // KT03, CHECK
    expect(shown('គុយទាវគ្រឿងសមុទ្រ')).toBe(false); // KT09, PRICE
  });

  it('run again: adds nothing and lists every dish as already there', async () => {
    const again = await run(false);
    expect(again.plan.add).toEqual([]);
    expect(again.plan.skip).toHaveLength(107);
    expect(new Set(again.plan.skip.map((s) => s.reason))).toEqual(new Set(['code']));
    expect(count('SELECT count(*) AS n FROM product')).toBe(107);
  });

  it('renames a dish added earlier with មីជី, and hides RN18 and RN19', () => {
    // an earlier list: MC02 with the wrong word and no code of its own, and the dropped RN18
    sql.run("UPDATE product SET title = 'មីជីគ្រឿងក្នុង' WHERE id = (SELECT product_id FROM product_variant WHERE barcode = 'MC02')", []);
    sql.run("UPDATE product_variant SET barcode = 'OLD-MC02' WHERE barcode = 'MC02'", []);
    sql.run("UPDATE product_variant SET barcode = 'RN18' WHERE barcode = 'RN01'", []);
    return run(false).then((r) => {
      expect(r.plan.rename).toEqual([{ productId: expect.any(String), from: 'មីជីគ្រឿងក្នុង', to: 'មីឆាគ្រឿងក្នុង' }]);
      // RN01 lost its code above, but a product named បាយស is there: skipped by name, not added twice
      expect(r.plan.add).toEqual([]);
      expect(r.plan.skip.find((x) => x.dish.code === 'RN01')).toMatchObject({ reason: 'name', productTitle: 'បាយស' });
      expect(r.plan.hide).toEqual([{ productId: expect.any(String), title: 'បាយស', code: 'RN18' }]);
      expect(count("SELECT count(*) AS n FROM product WHERE title = 'មីឆាគ្រឿងក្នុង'")).toBe(1);
      expect(count("SELECT count(*) AS n FROM product p JOIN product_variant v ON v.product_id = p.id WHERE v.barcode = 'RN18' AND p.is_for_sale = 0")).toBe(1);
    });
  });
});
