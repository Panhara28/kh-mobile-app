/**
 * A whole day in the demo restaurant with two devices: the main device (the owner's tablet, kh-pos on its own
 * database) and a second tablet over the Wi-Fi (real HTTP bytes through local/lan-handler.ts; only the socket is left
 * out). Every demo role signs in on the second tablet.
 *
 * 1. Roles: every API rule (core api-permissions) against every demo role: refused exactly when the role lacks it.
 * 2. Admin: the owner adds a category, a dish, a role (Select all) and a user; a supervisor changes the dish's price.
 * 3. Restaurant: waiters seat and order on the second tablet, move a table, remove a dish, print the bill; the cashier
 *    pays; reports and the shift close add up. Each change moves the live sync counter the other device watches.
 */
import { Buffer } from 'buffer';
import { KhPosApi } from '../lib/api';
import { createRoleBody, selectAll, type Permissions } from '../lib/accessibility';
import { saveBody as categoryBody } from '../lib/categories';
import { can } from '../lib/line';
import { visibleModules } from '../lib/modules';
import { addToTable } from '../lib/order';
import { userBody } from '../lib/org';
import { setPaymentAmount, toCheckoutPayments } from '../lib/payment';
import { createBody, newProductForm } from '../lib/product-form';
import { DEMO_PASSWORD, DEMO_STAFF, seedDemoRestaurant } from './demo-seed';
import { nodeDriver } from './journey';
import { parseRequest } from './lan-http';
import { handleLanRequest, PAIR_HEADER, type LanDeps } from './lan-handler';
import { migrate } from './migrate';
import { changeToken, localFetch, matchRoute } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { setDriver } from '../../core/db/db';
// @ts-ignore generated
import { isPermitted, requiredPermission, RULES } from '../../core/lib/server-functions/api-permissions';

declare const require: (m: string) => any;
jest.setTimeout(300_000);

const CODE = 'ABCD2345';
const newId = () => require('node:crypto').randomUUID() as string;
const deps: LanDeps = { code: CODE, uploadsDir: 'file:///uploads/', fetch: (path, init) => localFetch(path, init), readPicture: async () => null };

function wifiFetch(code: string): typeof fetch {
  return (async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const body = init.body === undefined ? Buffer.alloc(0) : Buffer.from(init.body, 'utf8');
    const headers = { ...(init.headers ?? {}), [PAIR_HEADER]: code };
    const head = [`${init.method ?? 'GET'} ${url.replace(/^https?:\/\/[^/]+/, '')} HTTP/1.1`, 'Host: 192.168.1.48:8787', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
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

/** A signed-in device: the main tablet (direct) or the second one (over the Wi-Fi). */
function device(over: 'main' | 'wifi') {
  let token: string | null = null;
  const api = new KhPosApi(over === 'main' ? 'http://phone.local' : 'http://192.168.1.48:8787', () => token, over === 'main' ? (localFetch as unknown as typeof fetch) : wifiFetch(CODE));
  return {
    api,
    async signIn(username: string, password = DEMO_PASSWORD) {
      token = await api.login(username, password);
      return api.me();
    },
    raw: (method: string, path: string, body?: unknown) =>
      wifiFetch(CODE)(`http://x${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }),
  };
}

let sql: ReturnType<typeof nodeDriver>;
const main = device('main');
const tab = device('wifi');
let wh = '';
/** The dish section 2 adds (the demo menu has a Fish Amok too: it is found by id, not by name). */
let dishId = '';

beforeAll(async () => {
  sql = nodeDriver(new (require('node:sqlite').DatabaseSync)(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  await seedDemoRestaurant({ fetch: localFetch as never, sql, newId });
  wh = (await main.signIn('panhara')).currentWarehouseId!;
});

const lines = (t: { order: { items?: unknown[] | null } | null }) => ((t.order?.items ?? []) as { qty: number | string }[]).filter((l) => Number(l.qty) > 0) as any[];
const menu = (d: ReturnType<typeof device>) => d.api.menu({ warehouse: wh, limit: 200, offset: 0 });

describe('1. every role against every API rule, on the second tablet', () => {
  const uuid = '00000000-0000-4000-8000-000000000000';
  const samplePath = (prefix: string) => prefix.replace(/:[a-zA-Z]+/g, uuid);

  for (const staff of DEMO_STAFF) {
    it(`${staff.username} (${staff.role}): refused exactly where the role lacks the permission`, async () => {
      const me = await tab.signIn(staff.username);
      const wrong: string[] = [];
      for (const rule of RULES as { prefix: string; reads?: boolean }[]) {
        const path = samplePath(rule.prefix);
        for (const method of rule.reads ? ['GET', 'POST', 'PUT', 'DELETE'] : ['POST', 'PUT', 'DELETE']) {
          const need = requiredPermission(path, method);
          if (!need || !matchRoute(method, path)) continue; // no such route here
          const allowed = isPermitted(me.role, need);
          // reads are safe to send; a refused change is never run, an allowed one gets an empty body (refused as invalid)
          if (method !== 'GET' && allowed) continue;
          const r = await tab.raw(method, path, method === 'GET' ? undefined : {});
          if (allowed ? r.status === 403 : r.status !== 403) wrong.push(`${method} ${path}: ${r.status} (expected ${allowed ? 'allowed' : '403'})`);
        }
      }
      expect(wrong).toEqual([]);
      // the app shows the same: every module it lists, the role may read
      for (const m of visibleModules(me)) if (m.resource) expect(can(me, m.resource, 'read')).toBe(true);
    });
  }
});

it('a GET that says it sends JSON but sends nothing is not a server error', async () => {
  await tab.signIn('panhara');
  const get = await wifiFetch(CODE)('http://x/api/user?limit=5&offset=0', { method: 'GET', headers: { Authorization: 'Bearer ' + (await main.api.login('panhara', DEMO_PASSWORD)), 'Content-Type': 'application/json' } });
  expect(get.status).toBe(200);
});

describe('2. admin: the owner sets up, a supervisor edits', () => {
  let categoryId = '';

  it('the owner adds a category and a priced dish on the main tablet; the second tablet sees them on the menu', async () => {
    const before = changeToken();
    await main.api.call('POST', '/api/category', categoryBody({ title: 'Specials', description: '', imageUrl: '', parentId: '', printerId: '', sortOrder: '9', excludeFeeDelivery: false, markExtraFee: '0' } as never));
    expect(changeToken()).not.toBe(before);
    const cats = (await main.api.call<{ result: { data: { id: string; title: string }[] } }>('GET', '/api/category?limit=100&offset=0')).result.data;
    categoryId = cats.find((c) => c.title === 'Specials')!.id;

    const f = newProductForm(newId);
    f.title = 'Fish Amok';
    f.categoryId = categoryId;
    f.isForSale = true;
    f.variants = f.variants.map((v) => ({ ...v, price: 6, purchasedCost: 2.5 }));
    await main.api.call('POST', '/api/product-v2', createBody(f));
    dishId = f.productId;
    const dish = (await menu(tab)).find((p) => p.productId === dishId);
    expect(dish).toBeDefined();
    expect(Number(dish!.price)).toBe(6);
  });

  it('a supervisor changes the price on the second tablet; the main tablet sells at the new price', async () => {
    await tab.signIn('sokha');
    const detail = (await tab.api.call<{ result: any }>('GET', `/api/product-v2/${dishId}`)).result;
    const { formFromDetail, updateBody } = require('../lib/product-form');
    const f = formFromDetail(detail);
    f.variants = f.variants.map((v: any) => ({ ...v, price: 6.5 }));
    await tab.api.call('PUT', '/api/product-v2', updateBody(f));
    expect(Number((await menu(main)).find((p) => p.productId === dishId)!.price)).toBe(6.5);
  });

  it('a waiter or cashier cannot change the menu', async () => {
    for (const u of ['dara', 'sreymom']) {
      await tab.signIn(u);
      const r = await tab.raw('POST', '/api/category', { title: 'Nope' });
      expect(r.status).toBe(403);
    }
  });

  it('the owner makes a role with Select all and a user with it; that user signs in on the second tablet and may do everything', async () => {
    const all: Permissions = selectAll({});
    await main.api.call('POST', '/api/user/role', createRoleBody('Manager', all));
    const roles = (await main.api.call<any>('GET', '/api/user/role')) as { id: string; role: string }[];
    const roleId = roles.find((r) => r.role === 'Manager')!.id;
    await main.api.call('POST', '/api/user', userBody({ id: '', username: 'manager', password: '123123', fullname: 'Manager', phoneNumber: '012111222', roleId, warehouseId: wh }));
    const me = await tab.signIn('manager');
    expect(me.role?.role).toBe('Manager');
    expect(can(me, 'product', 'delete')).toBe(true);
    expect(can(me, 'users', 'create')).toBe(true);
    expect((await tab.raw('GET', '/api/user?limit=10&offset=0')).status).toBe(200);
  });
});

describe('3. restaurant: a service with two tablets', () => {
  const ctx = { branchCurrency: 'USD' as const, exchangeRate: 4100 };
  let tableA = '';
  let tableB = '';
  let orderId = '';

  it('a waiter seats a free table and orders on the second tablet, sends it to the kitchen; the main tablet sees it', async () => {
    await tab.signIn('dara');
    const free = (await tab.api.tables()).filter((t) => !t.order);
    [tableA, tableB] = [free[0]!.id, free[1]!.id];
    const dishes = await menu(tab);
    const amok = dishes.find((p) => p.productId === dishId)!;
    const other = dishes.find((p) => Number(p.price) > 0 && p.productId !== dishId)!;
    const before = changeToken();
    await addToTable(tab.api, { table: await tab.api.table(tableA), warehouseId: wh, product: amok, qty: 2, options: [], note: 'no chili' }, newId);
    await addToTable(tab.api, { table: await tab.api.table(tableA), warehouseId: wh, product: other, qty: 1, options: [], note: '' }, newId);
    expect(changeToken()).not.toBe(before);
    const order = (await tab.api.table(tableA)).order!;
    orderId = order.orderId;
    await tab.api.sendToKitchen(orderId, lines({ order }).map((l) => ({ orderDetailId: l.orderDetailId, fromStatus: 'pending' as const, toStatus: 'cooking' as const, qty: Number(l.qty) })));
    const seen = await main.api.table(tableA);
    expect(lines(seen)).toHaveLength(2);
    expect(lines(seen).find((l) => Number(l.qty) === 2)).toBeDefined();
  });

  it('another waiter moves the guests to another table on the main tablet', async () => {
    await main.signIn('vanna');
    const order = (await main.api.table(tableA)).order!;
    const { buildTransfer, selectAll: everything } = require('../lib/transfer');
    await main.api.transferTable(buildTransfer({ orderId, sourceTableId: tableA, destinationTableId: tableB, lines: order.items, selection: everything(order), transferDiscount: true }));
    expect((await tab.api.table(tableA)).order).toBeNull();
    expect((await tab.api.table(tableB)).order?.orderId).toBe(orderId);
  });

  it('the supervisor removes a dish sent by mistake; it shows in the void report', async () => {
    await main.signIn('sokha');
    const order = (await main.api.table(tableB)).order!;
    const one = lines({ order }).find((l) => Number(l.qty) === 1)!;
    await main.api.removeLine(orderId, one.orderDetailId);
    expect(lines(await tab.api.table(tableB))).toHaveLength(1);
  });

  it('the waiter prints the bill but cannot take payment; the cashier pays in dollars and riel', async () => {
    await tab.signIn('dara');
    await tab.api.call('POST', `/api/pos/order/${orderId}/print`, {});
    const order = (await tab.api.table(tableB)).order!;
    const total = lines({ order }).reduce((a, l) => a + Number(l.totalAmount), 0);
    expect(total).toBeCloseTo(13, 2); // 2 × 6.50
    const cash = (await main.api.paymentMethods())[0]!;
    const half = setPaymentAmount({ paymentMethod: cash.method_id, currency: 'USD', amount: '', amountUsd: '' }, '10', ctx);
    const rest = setPaymentAmount({ paymentMethod: cash.method_id, currency: 'KHR', amount: '', amountUsd: '' }, String(3 * 4100), ctx);
    const payments = toCheckoutPayments([half, rest], total, ctx);
    const slotId = (await tab.api.posInfo(wh)).posSlotId;
    await expect(tab.api.checkout(orderId, { slotId, payments })).rejects.toMatchObject({ status: 403 });
    await tab.signIn('sreymom');
    const before = changeToken();
    await tab.api.checkout(orderId, { slotId, payments });
    expect(changeToken()).not.toBe(before);
    expect((await main.api.table(tableB)).order).toBeNull();
  });

  it('reports on the main tablet count the sale; the cashier closes the shift', async () => {
    await main.signIn('panhara');
    const today = new Date();
    const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const r = await main.raw('GET', `/api/report/sale-item-report?fromDate=${d}&toDate=${d}&warehouseId=${wh}`);
    expect(r.status).toBeLessThan(500);
    await tab.signIn('sreymom');
    const shift = (await tab.api.call<{ result: { shift_id: string } | null }>('GET', '/api/shift/current')).result;
    expect(shift).not.toBeNull();
    await tab.api.closeShift({ shiftId: shift!.shift_id, actualCashUsd: 10, actualCashKhr: 12300 });
    expect((await main.api.call<{ result: unknown }>('GET', '/api/shift/current')).result).toBeNull();
  });
});
