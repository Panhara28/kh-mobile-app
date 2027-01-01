/**
 * Two devices in one shop: the main device (kh-pos on its own database, local/server.ts) and a second device that
 * uses it over the Wi-Fi with the pairing code (real HTTP bytes through local/lan-handler.ts; only the socket is left
 * out). A waiter orders on one, the cashier pays on the other, both work on the same table at once, and each device's
 * live sync (lib/live-sync.ts) sees what the other saved.
 */
import { Buffer } from 'buffer';
import { KhPosApi } from '../lib/api';
import { startLiveSync } from '../lib/live-sync';
import { addToTable } from '../lib/order';
import { setPaymentAmount, toCheckoutPayments } from '../lib/payment';
import type { SqlDriver } from './driver';
import { nodeDriver } from './journey';
import { parseRequest } from './lan-http';
import { handleLanRequest, PAIR_HEADER, type LanDeps } from './lan-handler';
import { importMenu } from './menu-import/run';
import { migrate } from './migrate';
import { dispatch, localFetch } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../core/db/db';

declare const require: (m: string) => any;
jest.setTimeout(180_000);

const CODE = 'ABCD2345';
const newId = () => require('node:crypto').randomUUID() as string;
const deps: LanDeps = { code: CODE, uploadsDir: 'file:///uploads/', fetch: (path, init) => localFetch(path, init), readPicture: async () => null };

/** `fetch` for the second device: the request as bytes, answered by the main device's HTTP handling. */
function wifiFetch(code: string): typeof fetch {
  return (async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const body = init.body === undefined ? Buffer.alloc(0) : Buffer.from(init.body, 'utf8');
    const headers = { ...(init.headers ?? {}), [PAIR_HEADER]: code };
    const head = [`${init.method ?? 'GET'} ${url.replace(/^https?:\/\/[^/]+/, '')} HTTP/1.1`, 'Host: 192.168.1.20:8787', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
    if (init.body !== undefined) head.push(`Content-Length: ${body.length}`);
    const parsed = parseRequest(Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'latin1'), body]));
    if (parsed.kind !== 'done') throw new Error('request not parsed');
    const out = await handleLanRequest(parsed.request, deps);
    const end = out.indexOf('\r\n\r\n');
    const status = Number(out.slice(0, end).toString('latin1').split(' ')[1]);
    const text = out.slice(end + 4).toString('utf8');
    return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
  }) as unknown as typeof fetch;
}

let sql: SqlDriver;
let mainToken = '';
let otherToken = '';
let warehouseId = '';
/** The main device (the owner / cashier signs in here). */
const main = new KhPosApi('http://phone.local', () => mainToken, localFetch as unknown as typeof fetch);
/** The second device, over the Wi-Fi (a waiter signs in here). */
const other = new KhPosApi('http://192.168.1.20:8787', () => otherToken, wifiFetch(CODE));

/** A device's live sync with its timer in the test's hands: `tick()` runs one check. */
function liveSync(api: KhPosApi) {
  let next: (() => void) | null = null;
  let changes = 0;
  const stop = startLiveSync({ api, onChange: () => changes++, setTimer: (fn) => (next = fn), clearTimer: () => (next = null) });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return {
    changes: () => changes,
    async tick() {
      await settle();
      const fn = next;
      next = null;
      fn?.();
      await settle();
    },
    stop,
  };
}

const lines = (t: { order: { items?: { qty: number | string }[] | null } | null }) => (t.order?.items ?? []).filter((l) => Number(l.qty) > 0);

beforeAll(async () => {
  sql = nodeDriver(new (require('node:sqlite').DatabaseSync)(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  // the owner sets up the store on the main device
  await main.call('POST', '/api/user/first-user', { ownerName: 'Owner', warehouseName: 'Restaurant', address: 'PP', phoneNumber: '012345678', userName: 'owner', password: '123123' });
  mainToken = await main.login('owner', '123123');
  warehouseId = (await main.me()).currentWarehouseId!;
  await importMenu(
    { sql, dispatch: (path, init) => dispatch(path, init), tx: (fn) => createDb().tx(() => fn()), newId, now: () => '2027-01-01 10:00:00' },
    { authorization: `Bearer ${mainToken}`, warehouseId },
  );
  sql.run("UPDATE setting SET value = json_set(value, '$.completedAt', '2027-01-01 09:00:00') WHERE option = 'SETUP'", []);
  sql.run("UPDATE setting SET value = json_set(value, '$.onlyInStock', json('false')) WHERE option = 'PRODUCT_MENU'", []);
  sql.run("UPDATE setting SET value = 'USD' WHERE option = 'CURRENCY'", []);
  await main.generateTables({ count: 6, default: { key: 'T', capacity: 4, section: '', shape: '' } });
  await main.openShift({ openedCashUsd: 0, openedCashKhr: 0, exchangeRate: 4100 });
  // a waiter
  const role = newId();
  sql.run('INSERT INTO user_role (id, role, is_default, permissions, created_at) VALUES (?,?,0,?,?)', [
    role,
    'Service',
    JSON.stringify({ restaurant: 'read,create,update', 'order-preparation': 'read,create,update' }),
    '2027-01-01 09:00:00',
  ]);
  await main.call('POST', '/api/user', { username: 'waiter', password: '123123', fullname: 'Waiter', phoneNumber: '012000000', profile: '', roleId: role, warehouseId });
});

it('the second device reaches the main device only with the pairing code', async () => {
  const stranger = new KhPosApi('http://192.168.1.20:8787', () => null, wifiFetch('WRONG234'));
  await expect(stranger.call('GET', '/api/user/has-user')).rejects.toMatchObject({ kind: 'forbidden' });
  otherToken = await other.login('waiter', '123123');
  expect((await other.me()).username).toBe('waiter');
});

it('both devices see the same tables and menu', async () => {
  const [a, b] = await Promise.all([main.tables(), other.tables()]);
  expect(b.map((t) => t.table_name).sort()).toEqual(a.map((t) => t.table_name).sort());
  expect(a).toHaveLength(6);
  const menu = (q: KhPosApi) => q.menu({ warehouse: warehouseId, limit: 200, offset: 0 }).then((m) => m.map((p) => p.variantId).sort());
  expect(await menu(other)).toEqual(await menu(main));
});

it('a waiter orders on the second device: the main device sees it at once, and its live sync says so', async () => {
  const mainSync = liveSync(main);
  await mainSync.tick(); // first look at the counter
  const table = (await other.tables()).find((t) => t.table_name === 'T-01')!;
  const menu = (await other.menu({ warehouse: warehouseId, limit: 200, offset: 0 })).filter((p) => Number(p.price) > 0);
  for (const p of menu.slice(0, 2)) await addToTable(other, { table: await other.table(table.id), warehouseId, product: p, qty: 2, options: [], note: '' }, newId);
  const order = (await other.table(table.id)).order!;
  await other.sendToKitchen(order.orderId, lines({ order }).map((l: any) => ({ orderDetailId: l.orderDetailId, fromStatus: 'pending' as const, toStatus: 'cooking' as const, qty: Number(l.qty) })));

  await mainSync.tick();
  expect(mainSync.changes()).toBe(1); // the main device's screens reload
  const seen = await main.table(table.id);
  expect(seen.order?.orderId).toBe(order.orderId);
  expect(lines(seen)).toHaveLength(2);
  expect(lines(seen).every((l: any) => l.status?.some((s: any) => s.status === 'cooking'))).toBe(true);

  await mainSync.tick();
  expect(mainSync.changes()).toBe(1); // nothing new: no reload
  mainSync.stop();
});

it('both devices add to the same table at the same moment: nothing is lost', async () => {
  const table = (await main.tables()).find((t) => t.table_name === 'T-02')!;
  const menu = (await main.menu({ warehouse: warehouseId, limit: 200, offset: 0 })).filter((p) => Number(p.price) > 0);
  // the table's order is opened first (as the first tap does), then both devices tap at once
  await addToTable(main, { table: await main.table(table.id), warehouseId, product: menu[0]!, qty: 1, options: [], note: '' }, newId);
  const [onMain, onOther] = [await main.table(table.id), await other.table(table.id)];
  await Promise.all([
    addToTable(main, { table: onMain, warehouseId, product: menu[1]!, qty: 1, options: [], note: '' }, newId),
    addToTable(other, { table: onOther, warehouseId, product: menu[2]!, qty: 3, options: [], note: '' }, newId),
  ]);
  const [a, b] = await Promise.all([main.table(table.id), other.table(table.id)]);
  expect(lines(a)).toHaveLength(3);
  expect(lines(b).map((l: any) => [l.variantId, Number(l.qty)]).sort()).toEqual(lines(a).map((l: any) => [l.variantId, Number(l.qty)]).sort());
});

it('the cashier pays on the main device: the second device sees the table free, and its live sync says so', async () => {
  const otherSync = liveSync(other);
  await otherSync.tick();
  const table = (await main.tables()).find((t) => t.table_name === 'T-01')!;
  const order = (await main.table(table.id)).order!;
  const total = lines({ order }).reduce((a, l: any) => a + Number(l.totalAmount), 0);
  const ctx = { branchCurrency: 'USD' as const, exchangeRate: 4100 };
  const cash = (await main.paymentMethods())[0]!;
  const payments = toCheckoutPayments([setPaymentAmount({ paymentMethod: cash.method_id, currency: 'USD', amount: '', amountUsd: '' }, String(total), ctx)], total, ctx);
  await main.checkout(order.orderId, { slotId: (await main.posInfo(warehouseId)).posSlotId, payments });

  await otherSync.tick();
  expect(otherSync.changes()).toBe(1);
  expect((await other.table(table.id)).order).toBeNull();
  // and the waiter can't take a payment from the second device
  const t2 = (await other.tables()).find((t) => t.table_name === 'T-02')!;
  const o2 = (await other.table(t2.id)).order!;
  await expect(other.checkout(o2.orderId, { slotId: (await other.posInfo(warehouseId)).posSlotId, payments })).rejects.toMatchObject({ status: 403 });
  otherSync.stop();
});

it('a reading device moves no counter: only saved changes do', async () => {
  const sync = liveSync(other);
  await sync.tick();
  await main.tables();
  await other.menu({ warehouse: warehouseId, limit: 10, offset: 0 });
  await sync.tick();
  expect(sync.changes()).toBe(0);
  sync.stop();
});
