/** "Clear data on this phone" when the database file can't be deleted: emptied in place, then a new store can register. */
import { KhPosApi } from '../lib/api';
import { seedDemoRestaurant } from './demo-seed';
import { emptyDatabase, isBlank } from './erase';
import { nodeDriver } from './journey';
import { migrate } from './migrate';
import { localFetch } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { setDriver } from '../../core/db/db';

declare const require: (m: string) => any;
jest.setTimeout(120_000);

it('removes the store, users, menu, tables and sales, and the app registers a new store', async () => {
  const sql = nodeDriver(new (require('node:sqlite').DatabaseSync)(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  await seedDemoRestaurant({ fetch: localFetch as never, sql, newId: () => require('node:crypto').randomUUID() });
  expect(isBlank(sql)).toBe(false);

  emptyDatabase(sql);
  migrate(sql, migrations as { name: string; sql: string }[]);
  expect(isBlank(sql)).toBe(true);
  for (const t of ['product', 'restaurant_tables', 'customer_order', 'order_payment', 'setting']) {
    expect([t, Number(sql.all(`SELECT COUNT(*) AS n FROM "${t}"`, [])[0]!.n)]).toEqual([t, 0]);
  }

  let token: string | null = null;
  const api = new KhPosApi('http://phone.local', () => token, localFetch as unknown as typeof fetch);
  expect((await api.call<{ result: boolean }>('GET', '/api/user/has-user')).result).toBe(false);
  await api.call('POST', '/api/user/first-user', { ownerName: 'New owner', warehouseName: 'New shop', address: 'PP', phoneNumber: '012345678', userName: 'owner', password: '123123' });
  token = await api.login('owner', '123123');
  expect((await api.me()).username).toBe('owner');
});
