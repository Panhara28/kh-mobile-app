/**
 * The POS checked as each role of the demo restaurant (Owner panhara, Supervisor sokha, Cashier sreymom, Service dara),
 * through kh-pos on the phone: what each role may and may not do, staff kept to their own branch and order, prices and
 * discounts the server decides (not the request), and an order's money from the first dish to the report.
 */
import { KhPosApi, type MenuProduct } from '../lib/api';
import { addToTable } from '../lib/order';
import { DEMO_PASSWORD, seedDemoRestaurant } from './demo-seed';
import type { SqlDriver } from './driver';
import { nodeDriver } from './journey';
import { migrate } from './migrate';
import { localFetch } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { setDriver } from '../../core/db/db';

declare const require: (m: string) => any;
jest.setTimeout(300_000);

const newId = () => require('node:crypto').randomUUID() as string;
let sql: SqlDriver;
let warehouseId = '';
const tokens: Record<string, string> = {};
const as = (user: string) => new KhPosApi('http://phone.local', () => tokens[user] ?? null, localFetch as unknown as typeof fetch);

/** The status kh-pos answers a request with, as `user`. */
async function status(user: string, method: string, path: string, body?: unknown): Promise<number> {
  const headers: Record<string, string> = { authorization: `Bearer ${tokens[user]}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await localFetch(`http://phone.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) } as never);
  return r.status;
}
const one = <T,>(q: string, a: unknown[] = []) => sql.all(q, a)[0] as T;

beforeAll(async () => {
  sql = nodeDriver(new (require('node:sqlite').DatabaseSync)(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  await seedDemoRestaurant({ fetch: localFetch as never, sql, newId });
  for (const u of ['panhara', 'sokha', 'sreymom', 'dara']) tokens[u] = await as(u).login(u, DEMO_PASSWORD);
  warehouseId = (await as('panhara').me()).currentWarehouseId!;
});

describe('what each role may do', () => {
  // [method, path, body, who may (2xx/4xx that is not 401/403), who may not (403)]
  const DENIED: [string, string, unknown, string[]][] = [
    ['POST', '/api/setting/clean', {}, ['sokha', 'sreymom', 'dara']],
    ['PUT', '/api/setting', {}, ['sreymom', 'dara']],
    ['POST', '/api/upload-excel/user', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/upload-excel', {}, ['sreymom', 'dara']],
    ['GET', '/api/user', undefined, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/user', {}, ['sokha', 'sreymom', 'dara']],
    ['PUT', '/api/user/role', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/user/reset-password', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/warehouse', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/warehouse-v2', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/accounting/chart-of-account', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/printer', {}, ['sreymom', 'dara']],
    ['POST', '/api/product-v2', {}, ['sreymom', 'dara']],
    ['POST', '/api/product', {}, ['sreymom', 'dara']],
    ['POST', '/api/category', {}, ['sreymom', 'dara']],
    ['POST', '/api/discount', {}, ['sokha', 'sreymom', 'dara']],
    ['POST', '/api/payment/method', {}, ['sreymom', 'dara']],
    ['POST', '/api/inventory/stock-in', {}, ['sreymom', 'dara']],
    ['POST', '/api/pos/return', {}, ['dara']],
    ['PUT', '/api/pos/order/x/undo-from-complete-to-draft', {}, ['dara']],
    ['POST', '/api/shift/open', {}, ['dara']],
    ['GET', '/api/purchase-order', undefined, ['sokha', 'sreymom', 'dara']],
    ['GET', '/api/report/sale?startDate=2026-01-01&endDate=2026-12-31', undefined, ['dara']],
    ['GET', '/api/report/metrics?startDate=2026-01-01&endDate=2026-12-31', undefined, ['sreymom', 'dara']],
    ['GET', '/api/report/order/void', undefined, ['sreymom', 'dara']],
  ];

  it.each(DENIED)('%s %s is refused to the roles without the permission, not to the owner', async (method, path, body, denied) => {
    for (const u of denied) expect([u, await status(u, method, path, body)]).toEqual([u, 403]);
    expect(await status('panhara', method, path, body)).not.toBe(403);
  });

  it('everyone may still work the POS: read settings, the menu, tables and their own profile', async () => {
    for (const u of ['sokha', 'sreymom', 'dara']) {
      expect(await status(u, 'GET', `/api/setting?warehouseId=${warehouseId}`)).toBe(200);
      expect(await status(u, 'GET', `/api/category/menu?warehouse=${warehouseId}`)).toBe(200);
      expect(await status(u, 'GET', '/api/table')).toBe(200);
      expect(await status(u, 'GET', '/api/user/me')).toBe(200);
    }
  });

  it('a waiter cannot change their own role or anyone\'s password', async () => {
    const dara = await as('dara').me();
    expect(await status('dara', 'PUT', '/api/user', { id: dara.id, roleId: 'x' })).toBe(403);
    expect(await status('dara', 'POST', '/api/user/reset-password', { userId: dara.id, password: 'x' })).toBe(403);
  });
});

describe('the server decides prices and discounts', () => {
  let orderId = '';
  let product: MenuProduct;

  beforeAll(async () => {
    const api = as('dara');
    product = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).find((p) => !p.modifiers?.length && Number(p.price) > 0)!;
    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product, qty: 1, options: [], note: '' }, newId);
    orderId = (await api.table(table.id)).order!.orderId;
  });

  it('a dish added with price 0 is charged its menu price', async () => {
    const id = newId();
    expect(await status('dara', 'POST', `/api/pos/order/${orderId}/add-item`, { id, variantId: product.variantId, qty: 1, price: '0', discountAmount: '0' })).toBe(200);
    expect(Number(one<{ price: number }>('SELECT price FROM customer_order_detail WHERE order_detail_id = ?', [id]).price)).toBe(Number(product.price));
  });

  it('refuses a quantity of 0 or less, and a line discount over the line', async () => {
    const add = (qty: number, discountAmount = '0') => status('dara', 'POST', `/api/pos/order/${orderId}/add-item`, { id: newId(), variantId: product.variantId, qty, price: String(product.price), discountAmount });
    expect(await add(0)).toBe(400);
    expect(await add(-2)).toBe(400);
    expect(await add(1, '-5')).toBe(400);
    expect(await add(1, String(Number(product.price) * 3))).toBe(400);
  });

  it('refuses a negative quantity update', async () => {
    const line = one<{ order_detail_id: string }>('SELECT order_detail_id FROM customer_order_detail WHERE order_id = ? LIMIT 1', [orderId]);
    expect(await status('dara', 'PUT', `/api/pos/order/${orderId}/update-item-qty`, { item_id: line.order_detail_id, qty: '-3' })).toBe(400);
  });

  it('a manual discount is between 0 and the item: no negative, over 100% or over the item total', async () => {
    const line = one<{ order_detail_id: string; price: number; qty: number }>('SELECT order_detail_id, price, qty FROM customer_order_detail WHERE order_id = ? LIMIT 1', [orderId]);
    const put = (amount: number, discountType: string) => status('sreymom', 'PUT', `/api/pos/order/${orderId}/promotion`, [{ itemId: line.order_detail_id, amount, discountType }]);
    expect(await put(-1, 'AMOUNT')).toBe(400);
    expect(await put(150, 'PERCENTAGE')).toBe(400);
    expect(await put(Number(line.price) * Number(line.qty) + 1, 'AMOUNT')).toBe(400);
    expect(await put(10, 'PERCENTAGE')).toBe(200);
    expect(await put(0, 'PERCENTAGE')).toBe(200);
  });

  it('an option costs its menu price, not the price sent', async () => {
    const withOptions = (await as('dara').menu({ warehouse: warehouseId, limit: 100, offset: 0 })).find((p) => p.modifiers?.some((m) => m.items?.some((i) => Number(i.price) > 0)))!;
    const option = withOptions.modifiers!.flatMap((m) => m.items ?? []).find((i) => Number(i.price) > 0)!;
    const id = newId();
    await status('dara', 'POST', `/api/pos/order/${orderId}/add-item`, { id, variantId: withOptions.variantId, qty: 1, price: String(withOptions.price), discountAmount: '0' });
    expect(await status('dara', 'POST', `/api/pos/order/${orderId}/modifier`, { orderDetailId: id, modifierItemId: option.id, price: 0 })).toBe(200);
    const row = one<{ price: number }>('SELECT price FROM order_detail_modifier WHERE order_detail_id = ? AND modifier_item_id = ?', [id, option.id]);
    expect(Number(row.price)).toBe(Number(option.price));
  });
});

describe('staff stay in their own branch and order', () => {
  let otherOrder = '';
  let otherItem = '';

  beforeAll(async () => {
    // a second branch, with the cashier moved to it
    const branch = newId();
    const cols = sql.all("SELECT name FROM pragma_table_info('warehouse')", []).map((r) => String(r.name));
    const row: Record<string, unknown> = { id: branch, name: 'Second branch', created_at: '2026-12-29 10:00:00' };
    const use = Object.keys(row).filter((k) => cols.includes(k));
    sql.run(`INSERT INTO warehouse (${use.join(',')}) VALUES (${use.map(() => '?').join(',')})`, use.map((k) => row[k]));
    sql.run('UPDATE user SET warehouse_id = ? WHERE username = ?', [branch, 'sreymom']);
    const open = one<{ order_id: string }>("SELECT order_id FROM customer_order WHERE warehouse_id = ? AND order_status = 'DRAFT' LIMIT 1", [warehouseId]);
    otherOrder = open.order_id;
    otherItem = one<{ order_detail_id: string }>('SELECT order_detail_id FROM customer_order_detail WHERE order_id = ? LIMIT 1', [otherOrder]).order_detail_id;
  });

  afterAll(() => {
    sql.run('UPDATE user SET warehouse_id = ? WHERE username = ?', [warehouseId, 'sreymom']);
  });

  it("a cashier of another branch can't read or change this branch's order", async () => {
    expect(await status('sreymom', 'GET', `/api/pos/order/${otherOrder}`)).toBe(403);
    expect(await status('sreymom', 'POST', `/api/pos/order/${otherOrder}/add-item`, { id: newId(), variantId: 'x', qty: 1, price: '1', discountAmount: '0' })).toBe(403);
    expect(await status('sreymom', 'DELETE', `/api/pos/order/${otherOrder}/remove-item`, { item_id: otherItem })).toBe(403);
    expect(await status('sreymom', 'POST', `/api/pos/order/${otherOrder}/checkout`, { slotId: 'x', payments: [] })).toBe(403);
  });

  it("can't open an order in this branch", async () => {
    const info = await as('panhara').posInfo(warehouseId);
    expect(await status('sreymom', 'POST', '/api/pos/order', { warehouseId, slotId: info.posSlotId, customerId: info.posCustomerId, invoiceNo: 999999, items: [] })).toBe(403);
  });

  it("the owner works in every branch", async () => {
    expect(await status('panhara', 'GET', `/api/pos/order/${otherOrder}`)).toBe(200);
  });

  it("one order's address can't change another order's item", async () => {
    const mine = one<{ order_id: string }>("SELECT order_id FROM customer_order WHERE warehouse_id = ? AND order_status = 'DRAFT' AND order_id <> ? LIMIT 1", [warehouseId, otherOrder]).order_id;
    expect(await status('dara', 'DELETE', `/api/pos/order/${mine}/remove-item`, { item_id: otherItem })).toBe(403);
    expect(await status('dara', 'PUT', `/api/pos/order/${mine}/update-item-qty`, { item_id: otherItem, qty: '9' })).toBe(403);
    expect(await status('dara', 'PUT', `/api/pos/order/${mine}/promotion`, [{ itemId: otherItem, amount: 100, discountType: 'PERCENTAGE' }])).toBe(403);
  });
});

describe("an order's money, from the first dish to the report", () => {
  const cents = (n: number) => Math.round(n * 100) / 100;
  let orderId = '';
  let slotId = '';
  let methodId = '';
  let x: MenuProduct;
  let y: MenuProduct;
  let optionPrice = 0;
  const lines = () => sql.all('SELECT order_detail_id, variant_id, qty, price, discount_amount, modifer_amount, total_amount FROM customer_order_detail WHERE order_id = ? AND qty > 0', [orderId]) as Record<string, number | string>[];
  const orderStatus = () => one<{ order_status: string }>('SELECT order_status FROM customer_order WHERE order_id = ?', [orderId]).order_status;
  const total = () => cents(lines().reduce((a, l) => a + Number(l.total_amount), 0));

  beforeAll(async () => {
    const api = as('sreymom');
    const menu = await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 });
    x = menu.find((p) => !p.modifiers?.length && Number(p.price) > 0 && p.discountedPrice == null)!;
    y = menu.find((p) => p.modifiers?.some((m) => m.items?.some((i) => Number(i.price) > 0)))!;
    const option = y.modifiers!.flatMap((m) => m.items ?? []).find((i) => Number(i.price) > 0)!;
    optionPrice = Number(option.price);
    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product: x, qty: 2, options: [], note: '' }, newId);
    orderId = (await api.table(table.id)).order!.orderId;
    await addToTable(api, { table: await api.table(table.id), warehouseId, product: y, qty: 1, options: [option as never], note: '' }, newId);
    slotId = (await api.posInfo(warehouseId)).posSlotId;
    methodId = (await api.paymentMethods())[0]!.method_id;
  });

  it('each line is price × qty + options − discounts, and the order is the sum of its lines', async () => {
    const [lx, ly] = [lines().find((l) => l.variant_id === x.variantId)!, lines().find((l) => l.variant_id === y.variantId)!];
    expect(Number(lx.total_amount)).toBeCloseTo(2 * Number(x.price), 2);
    expect(Number(ly.total_amount)).toBeCloseTo(Number(y.price) + optionPrice, 2);
    // 10% off the first line
    await as('sreymom').setManualDiscount(orderId, { itemId: String(lx.order_detail_id), amount: 10, discountType: 'PERCENTAGE' });
    const after = lines().find((l) => l.variant_id === x.variantId)!;
    const off = Math.floor(Math.round(2 * Number(x.price) * 100) * 10 / 100) / 100;
    expect(Number(after.discount_amount)).toBeCloseTo(off, 2);
    expect(Number(after.total_amount)).toBeCloseTo(2 * Number(x.price) - off, 2);
    expect(total()).toBeCloseTo(cents(2 * Number(x.price) - off + Number(y.price) + optionPrice), 2);
    // the screen's total (lib/payment orderTotal) is the same
    const shown = (await as('sreymom').table(one<{ table_number: string }>('SELECT table_number FROM customer_order WHERE order_id = ?', [orderId]).table_number)).order!;
    expect(cents((shown.items ?? []).filter((l) => Number(l.qty) > 0).reduce((a, l) => a + Number(l.totalAmount), 0))).toBe(total());
  });

  it.each([
    ['no payment', () => []],
    ['a cent short', () => [{ amount: total() - 0.01, paymentMethod: methodId, currency: 'USD', amountUsd: total() - 0.01, exchangeRate: 4100, used: total() - 0.01 }]],
    ['riel at a made-up rate', () => [{ amount: 4100, paymentMethod: methodId, currency: 'KHR', amountUsd: total(), exchangeRate: 4100 / total(), used: total() }]],
    ['a converted amount that does not match', () => [{ amount: 100, paymentMethod: methodId, currency: 'KHR', amountUsd: total(), exchangeRate: 4100, used: total() }]],
    ['a negative payment', () => [{ amount: total() + 5, paymentMethod: methodId, currency: 'USD', amountUsd: total() + 5, exchangeRate: 4100, used: total() + 5 }, { amount: -5, paymentMethod: methodId, currency: 'USD', amountUsd: -5, exchangeRate: 4100, used: -5 }]],
  ])('refuses %s, and the order stays open and unpaid', async (_why, payments) => {
    expect(await status('sreymom', 'POST', `/api/pos/order/${orderId}/checkout`, { slotId, payments: payments() })).toBe(400);
    expect(orderStatus()).toBe('DRAFT');
    expect(one<{ n: number }>('SELECT COUNT(*) AS n FROM order_payment WHERE order_id = ?', [orderId]).n).toBe(0);
  });

  it('pays half in dollars and the rest in riel with change: the payments used are the total', async () => {
    const t = total();
    const usd = cents(t / 2);
    const rielDue = (t - usd) * 4100;
    const riel = Math.ceil(rielDue / 100) * 100 + 1000; // rounded up to 100៛, plus 1,000៛ change
    await as('sreymom').checkout(orderId, {
      slotId,
      payments: [
        { amount: usd, paymentMethod: methodId, currency: 'USD', amountUsd: usd, exchangeRate: 4100, used: usd },
        { amount: riel, paymentMethod: methodId, currency: 'KHR', amountUsd: riel / 4100, exchangeRate: 4100, used: cents(t - usd) },
      ],
    });
    expect(orderStatus()).toBe('COMPLETED');
    const paid = sql.all('SELECT amount, amount_usd, amount_used AS used, currency FROM order_payment WHERE order_id = ?', [orderId]) as Record<string, number>[];
    expect(cents(paid.reduce((a, p) => a + Number(p.used), 0))).toBe(t);
    expect(paid.reduce((a, p) => a + Number(p.amount_usd), 0)).toBeGreaterThan(t); // the change
  });

  it("the sales report counts the order's lines at what was charged", async () => {
    const day = one<{ paid_at: string }>('SELECT paid_at FROM customer_order WHERE order_id = ?', [orderId]).paid_at.slice(0, 10);
    const r = await as('panhara').call<{ result: { order_detail_id: string; total_amount: number }[] }>('GET', `/api/report/sale?startDate=${day} 00:00:00&endDate=${day} 23:59:59`);
    const mine = new Set(lines().map((l) => String(l.order_detail_id)));
    const counted = (r.result ?? []).filter((l) => mine.has(String(l.order_detail_id)));
    expect(counted).toHaveLength(2);
    expect(cents(counted.reduce((a, l) => a + Number(l.total_amount), 0))).toBe(total());
  });

  it('a paid order is reopened by the cashier (not a waiter): its payments are removed, then it is paid again', async () => {
    expect(await status('dara', 'PUT', `/api/pos/order/${orderId}/undo-from-complete-to-draft`, {})).toBe(403);
    await as('sreymom').undoOrder(orderId);
    expect(orderStatus()).toBe('DRAFT');
    expect(one<{ n: number }>('SELECT COUNT(*) AS n FROM order_payment WHERE order_id = ?', [orderId]).n).toBe(0);
    const t = total();
    await as('sreymom').checkout(orderId, { slotId, payments: [{ amount: t, paymentMethod: methodId, currency: 'USD', amountUsd: t, exchangeRate: 4100, used: t }] });
    expect(orderStatus()).toBe('COMPLETED');
  });

  it("a paid order can't be changed", async () => {
    const line = lines()[0]!;
    expect(await status('sreymom', 'POST', `/api/pos/order/${orderId}/add-item`, { id: newId(), variantId: x.variantId, qty: 1, price: String(x.price), discountAmount: '0' })).not.toBe(200);
    expect(await status('sreymom', 'PUT', `/api/pos/order/${orderId}/promotion`, [{ itemId: String(line.order_detail_id), amount: 50, discountType: 'PERCENTAGE' }])).not.toBe(200);
    expect(await status('sreymom', 'POST', `/api/pos/order/${orderId}/checkout`, { slotId, payments: [] })).not.toBe(200);
  });
});

describe('the cash drawer at shift close, in a dollar store and a riel store', () => {
  const cents = (n: number) => Math.round(n * 100) / 100;

  /** A new order of `qty` × the first plain dish at a free table, and its total. */
  async function newOrder(qty: number): Promise<{ orderId: string; total: number }> {
    const api = as('sreymom');
    const product = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).find((p) => !p.modifiers?.length && Number(p.price) > 0 && p.discountedPrice == null)!;
    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product, qty, options: [], note: '' }, newId);
    const orderId = (await api.table(table.id)).order!.orderId;
    const total = cents((sql.all('SELECT total_amount FROM customer_order_detail WHERE order_id = ? AND qty > 0', [orderId]) as { total_amount: number }[]).reduce((a, l) => a + Number(l.total_amount), 0));
    return { orderId, total };
  }

  async function freshShift(openedCashUsd: number, openedCashKhr: number) {
    const api = as('sreymom');
    const open = await api.currentShift();
    if (open) await api.closeShift({ shiftId: (open as { shift_id: string }).shift_id, actualCashUsd: 0, actualCashKhr: 0 });
    await api.openShift({ openedCashUsd, openedCashKhr, exchangeRate: 4100 });
  }

  const receipt = async () => ((await as('sreymom').call<{ result: { receipt: { closedCashUsd: number; closedCashKhr: number; amountByMethod: Record<string, { usd: number; khr: number; qty: number }> } } }>('GET', '/api/shift/current')).result.receipt);

  let cash = '';
  let bank = '';
  let slotId = '';
  beforeAll(async () => {
    cash = one<{ method_id: string }>("SELECT method_id FROM payment_method WHERE upper(method) = 'CASH' LIMIT 1").method_id;
    sql.run("INSERT OR IGNORE INTO payment_method (method_id, method, created_at) VALUES ('bank-audit', 'ABA Bank', '2026-01-01 00:00:00')", []);
    bank = 'bank-audit';
    slotId = (await as('sreymom').posInfo(warehouseId)).posSlotId;
  });

  const setCurrency = (c: 'USD' | 'KHR') => sql.run("UPDATE setting SET value = ? WHERE option = 'CURRENCY'", [c]);
  afterAll(() => setCurrency('USD'));

  it('dollar store: dollars and riel in cash land in their own drawer, the bank stays out, change is not kept', async () => {
    setCurrency('USD');
    await freshShift(20, 10000);
    const a = await newOrder(2); // paid $50 cash, change given
    await as('sreymom').checkout(a.orderId, { slotId, payments: [{ amount: 50, paymentMethod: cash, currency: 'USD', amountUsd: 50, exchangeRate: 4100, used: a.total }] });
    const b = await newOrder(1); // paid in riel, rounded up
    const riel = Math.ceil((b.total * 4100) / 100) * 100;
    await as('sreymom').checkout(b.orderId, { slotId, payments: [{ amount: riel, paymentMethod: cash, currency: 'KHR', amountUsd: riel / 4100, exchangeRate: 4100, used: b.total }] });
    const c = await newOrder(1); // by bank
    await as('sreymom').checkout(c.orderId, { slotId, payments: [{ amount: c.total, paymentMethod: bank, currency: 'USD', amountUsd: c.total, exchangeRate: 4100, used: c.total }] });

    const r = await receipt();
    expect(r.closedCashUsd).toBeCloseTo(20 + a.total, 2);
    expect(r.closedCashKhr).toBeCloseTo(10000 + b.total * 4100, 0);
    expect(r.amountByMethod['ABA Bank']!.usd).toBeCloseTo(c.total, 2);
  });

  it('riel store: riel paid counts as riel and dollars as dollars', async () => {
    setCurrency('KHR');
    await freshShift(10, 40000);
    // the store's prices are riel now: the same numbers are read as riel
    const a = await newOrder(1);
    await as('sreymom').checkout(a.orderId, { slotId, payments: [{ amount: a.total, paymentMethod: cash, currency: 'KHR', amountUsd: a.total, exchangeRate: 4100, used: a.total }] });
    const b = await newOrder(1);
    const usd = b.total / 4100;
    await as('sreymom').checkout(b.orderId, { slotId, payments: [{ amount: usd, paymentMethod: cash, currency: 'USD', amountUsd: usd * 4100, exchangeRate: 4100, used: b.total }] });

    const r = await receipt();
    expect(r.closedCashKhr).toBeCloseTo(40000 + a.total, 0);
    expect(r.closedCashUsd).toBeCloseTo(10 + usd, 4);
  });

  it('end of day: total sale is the paid lines, payments are what was used of them (the change is not sales)', async () => {
    setCurrency('USD');
    const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const r = (await as('panhara').call<{ result: { totalSale: number; transactionCount: number; paymentSummary: Record<string, { amount: number }> } }>('GET', `/api/report/end-of-day?startDate=${day} 00:00:00&endDate=${day} 23:59:59&warehouseId=${warehouseId}`)).result;
    const orders = sql.all("SELECT order_id FROM customer_order WHERE warehouse_id = ? AND order_status = 'COMPLETED' AND substr(paid_at, 1, 10) = ?", [warehouseId, day]).map((o) => String(o.order_id));
    const marks = orders.map(() => '?').join(',');
    const sale = (sql.all(`SELECT total_amount FROM customer_order_detail WHERE order_id IN (${marks})`, orders) as { total_amount: number }[]).reduce((a, l) => a + Number(l.total_amount), 0);
    const used = (sql.all(`SELECT amount_used FROM order_payment WHERE deleted_at IS NULL AND order_id IN (${marks})`, orders) as { amount_used: number }[]).reduce((a, p) => a + Number(p.amount_used), 0);
    expect(orders.length).toBeGreaterThan(3);
    expect(r.transactionCount).toBe(orders.length);
    expect(r.totalSale).toBeCloseTo(sale, 2);
    expect(Object.values(r.paymentSummary).reduce((a, p) => a + p.amount, 0)).toBeCloseTo(used, 2);
  });
});

describe('stock: in, out, move, count, sell, return and purchase', () => {
  let variantId = '';
  let pos = '';
  let back = '';
  const stock = (slot: string) => Number(one<{ q: number | null }>('SELECT SUM(qty) AS q FROM inventory WHERE variant_id = ? AND slot_id = ?', [variantId, slot]).q ?? 0);
  const ok = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { authorization: `Bearer ${tokens.panhara}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await localFetch(`http://phone.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) } as never);
    const text = await r.text();
    if (r.status >= 300) throw new Error(`${method} ${path} ${r.status} ${text.slice(0, 300)}`);
    return JSON.parse(text || '{}');
  };

  beforeAll(async () => {
    const { createBody, newProductForm } = require('../lib/product-form');
    const cat = one<{ id: string }>('SELECT id FROM product_category WHERE delete_date IS NULL LIMIT 1').id;
    const f = newProductForm(newId);
    f.title = 'Coca Cola can';
    f.categoryId = cat;
    f.isForSale = true;
    f.trackStock = true;
    f.variants[0].price = 1;
    f.variants[0].purchasedCost = 0.4;
    await ok('POST', '/api/product-v2', createBody(f));
    variantId = one<{ id: string }>("SELECT v.id FROM product_variant v JOIN product p ON p.id = v.product_id WHERE p.title = 'Coca Cola can'").id;
    pos = (await as('panhara').posInfo(warehouseId)).posSlotId;
    back = newId();
    sql.run("INSERT INTO warehouse_slot (id, slot_name, warehouse_id, slot_status, created_at) VALUES (?, 'Back store', ?, 'ACTIVE', '2026-12-29 10:00:00')", [back, warehouseId]);
  });

  it('stock in 24, out 4: 20 left; out more than there is or a quantity of 0 is refused', async () => {
    await ok('POST', '/api/inventory/stock-in', { variantId, slotId: pos, qty: 24, costPerUnit: 0.4 });
    await ok('POST', '/api/inventory/stock-out', { variantId, slotId: pos, qty: 4 });
    expect(stock(pos)).toBe(20);
    await expect(ok('POST', '/api/inventory/stock-out', { variantId, slotId: pos, qty: 999 })).rejects.toThrow();
    await expect(ok('POST', '/api/inventory/stock-in', { variantId, slotId: pos, qty: 0 })).rejects.toThrow();
    await expect(ok('POST', '/api/inventory/stock-in', { variantId, slotId: pos, qty: -5 })).rejects.toThrow();
    expect(stock(pos)).toBe(20);
  });

  it('moves 5 to the back store; moving more than there is, 0, or a negative amount is refused', async () => {
    await ok('POST', '/api/inventory/transfer', { variantId, currentSlotId: pos, destinationSlotId: back, qty: 5 });
    expect([stock(pos), stock(back)]).toEqual([15, 5]);
    await expect(ok('POST', '/api/inventory/transfer', { variantId, currentSlotId: pos, destinationSlotId: back, qty: 999 })).rejects.toThrow();
    await expect(ok('POST', '/api/inventory/transfer', { variantId, currentSlotId: pos, destinationSlotId: back, qty: -5 })).rejects.toThrow();
    await expect(ok('POST', '/api/inventory/transfer', { variantId, currentSlotId: pos, destinationSlotId: back, qty: 0 })).rejects.toThrow();
    expect([stock(pos), stock(back)]).toEqual([15, 5]);
  });

  it('a count sets what is on the shelf', async () => {
    const detail = (await ok('GET', `/api/inventory/get-stock-detail-for-counting?variant_id=${variantId}&slot_id=${back}`)).result;
    const lot = detail.stockLot[0].lot;
    await ok('POST', '/api/inventory/count-stock', { variantId, slotId: back, stockLot: [{ lot: { id: lot.id }, stock: 3 }] });
    expect(stock(back)).toBe(3);
  });

  let orderId = '';
  let itemId = '';
  it('selling 2 takes them from the POS shelf', async () => {
    const api = as('sreymom');
    const product = (await api.menu({ warehouse: warehouseId, limit: 200, offset: 0 })).find((p) => p.variantId === variantId)!;
    expect(product).toBeTruthy();
    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product, qty: 2, options: [], note: '' }, newId);
    orderId = (await api.table(table.id)).order!.orderId;
    const line = one<{ order_detail_id: string; total_amount: number }>('SELECT order_detail_id, total_amount FROM customer_order_detail WHERE order_id = ?', [orderId]);
    itemId = line.order_detail_id;
    const cash = one<{ method_id: string }>("SELECT method_id FROM payment_method WHERE upper(method) = 'CASH' LIMIT 1").method_id;
    const t = Number(line.total_amount);
    await api.checkout(orderId, { slotId: pos, payments: [{ amount: t, paymentMethod: cash, currency: 'USD', amountUsd: t, exchangeRate: 4100, used: t }] });
    expect(stock(pos)).toBe(13);
  });

  it('a return refunds at most what was charged, once per portion, and only on a paid order', async () => {
    const ret = (quantity: number, refundAmount: number, order = orderId, item = itemId) => status('sreymom', 'POST', '/api/pos/return', [{ orderId: order, orderItemId: item, quantity, refundAmount }]);
    expect(await ret(1, 1000)).toBe(400); // more than the can cost
    expect(await ret(3, 3)).not.toBe(200); // more than was sold
    const draft = one<{ order_id: string }>("SELECT order_id FROM customer_order WHERE order_status = 'DRAFT' LIMIT 1").order_id;
    expect(await ret(1, 0, draft)).toBe(400); // item not in that order / unpaid
    expect(await ret(1, 1)).toBe(200);
    expect(await ret(1, 1)).toBe(200);
    expect(await ret(1, 1)).not.toBe(200); // both returned already
    expect(Number(one<{ s: number }>('SELECT SUM(refund_amount) AS s FROM order_return WHERE order_item_id = ?', [itemId]).s)).toBe(2);
  });

  it('a purchase order received puts the stock on the shelf, never more than was ordered', async () => {
    const supplier = (await ok('POST', '/api/supplier', { name: 'Drinks Co', contactName: 'A', contactPhone: '012', contactEmail: '', address: 'PP' }));
    const supplierId = supplier.result?.id ?? supplier.id ?? one<{ id: string }>("SELECT id FROM supplier WHERE name = 'Drinks Co'").id;
    const { createPoBody } = require('../lib/purchase');
    const body = createPoBody({ supplierId, warehouseId, purchasedAt: '2026-12-29', expectedAt: null, note: '', lines: [{ variantId, name: 'Coca Cola can', qty: 12, cost: 0.4 }], extras: [] }, newId);
    await ok('POST', '/api/purchase-order', body);
    const po = one<{ id: string }>('SELECT id FROM supplier_purchase_order ORDER BY created_at DESC LIMIT 1');
    const detail = (await ok('GET', `/api/purchase-order/detail/${po.id}`)).result;
    const { statusBody } = require('../lib/purchase');
    await ok('PUT', '/api/purchase-order', statusBody(detail, 'approved'));
    const line = detail.items[0];
    await expect(ok('POST', '/api/purchase-order/receive', { purchaseOrderId: po.id, receivedItems: [{ purchaseOrderDetailId: line.id, slotId: back, qty: 13, costPerUnit: 0.4 }] })).rejects.toThrow();
    await ok('POST', '/api/purchase-order/receive', { purchaseOrderId: po.id, receivedItems: [{ purchaseOrderDetailId: line.id, slotId: back, qty: 12, costPerUnit: 0.4 }] });
    expect(stock(back)).toBe(15);
    await expect(ok('POST', '/api/purchase-order/receive', { purchaseOrderId: po.id, receivedItems: [{ purchaseOrderDetailId: line.id, slotId: back, qty: 1, costPerUnit: 0.4 }] })).rejects.toThrow();
    expect(stock(back)).toBe(15);
  });
});

describe('a checkout taken offline, sent after the exchange rate changed', () => {
  it("is accepted at the rate of a recent shift, not at one the store never used", async () => {
    const api = as('sreymom');
    const product = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).find((p) => !p.modifiers?.length && Number(p.price) > 0 && p.discountedPrice == null)!;
    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product, qty: 1, options: [], note: '' }, newId);
    const orderId = (await api.table(table.id)).order!.orderId;
    const t = Number(one<{ s: number }>('SELECT SUM(total_amount) AS s FROM customer_order_detail WHERE order_id = ?', [orderId]).s);
    const slotId = (await api.posInfo(warehouseId)).posSlotId;
    const cash = one<{ method_id: string }>("SELECT method_id FROM payment_method WHERE upper(method) = 'CASH' LIMIT 1").method_id;
    // the rate was 4100 when paid (today's shifts), then changed to 4000
    sql.run("UPDATE setting SET value = '4000' WHERE option = 'EXCHANGE_RATE'", []);
    const riel = (rate: number) => [{ amount: Math.round(t * rate), paymentMethod: cash, currency: 'KHR', amountUsd: Math.round(t * rate) / rate, exchangeRate: rate, used: t }];
    expect(await status('sreymom', 'POST', `/api/pos/order/${orderId}/checkout`, { slotId, payments: riel(3000) })).toBe(400);
    expect(await status('sreymom', 'POST', `/api/pos/order/${orderId}/checkout`, { slotId, payments: riel(4100) })).toBe(200);
    sql.run("UPDATE setting SET value = '4100' WHERE option = 'EXCHANGE_RATE'", []);
  });
});

describe('a retail sale (no table) with a sale discount, priced by the app', () => {
  it("the app's total is what the server charges, to the cent, for percentage and amount discounts", async () => {
    const { addToCart, retailDiscount, retailOrderBody } = require('../lib/retail');
    const { toCheckoutPayments } = require('../lib/payment');
    const api = as('sreymom');
    const menu = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).filter((p) => !p.modifiers?.length && Number(p.price) > 0 && p.discountedPrice == null);
    const info = await api.posInfo(warehouseId);
    const cash = one<{ method_id: string }>("SELECT method_id FROM payment_method WHERE upper(method) = 'CASH' LIMIT 1").method_id;
    for (const discount of [{ type: 'PERCENTAGE', value: 15 }, { type: 'AMOUNT', value: 1.37 }, null]) {
      let cart: unknown[] = [];
      for (const [i, p] of menu.slice(0, 3).entries()) cart = addToCart(cart, { variantId: p.variantId, productId: p.productId, name: p.productTitle, price: Number(p.price), barcode: '' }, newId, i + 1);
      const priced = retailDiscount(cart, discount);
      const orderId = newId();
      await api.createRetailOrder(retailOrderBody({ warehouseId, slotId: info.posSlotId, customerId: info.posCustomerId, invoiceNo: await api.nextInvoiceNumber(), orderId }, cart));
      for (const d of priced.rows) await api.setManualDiscount(orderId, { itemId: d.lineId, amount: d.amount, discountType: d.discountType });
      const server = Math.round((sql.all('SELECT total_amount FROM customer_order_detail WHERE order_id = ? AND qty > 0', [orderId]) as { total_amount: number }[]).reduce((a, l) => a + Number(l.total_amount), 0) * 100) / 100;
      expect([discount?.type ?? 'none', server]).toEqual([discount?.type ?? 'none', priced.total]);
      // paid with a $20 note, built the way the payment sheet builds it
      const payments = toCheckoutPayments([{ paymentMethod: cash, currency: 'USD', amount: '20', amountUsd: '20' }], priced.total, { branchCurrency: 'USD', exchangeRate: 4100 });
      await api.checkout(orderId, { slotId: info.posSlotId, payments });
      const used = (sql.all('SELECT amount_used FROM order_payment WHERE order_id = ?', [orderId]) as { amount_used: number }[]).reduce((a, p) => a + Number(p.amount_used), 0);
      expect(Math.round(used * 100) / 100).toBe(server);
    }
  });
});

describe('production and replenishment', () => {
  const ok = async (method: string, path: string, body?: unknown, user = 'panhara') => {
    const headers: Record<string, string> = { authorization: `Bearer ${tokens[user]}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await localFetch(`http://phone.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) } as never);
    const text = await r.text();
    if (r.status >= 300) throw new Error(`${method} ${path} ${r.status} ${text.slice(0, 300)}`);
    return JSON.parse(text || '{}');
  };
  const stock = (variantId: string, slot: string) => Number(one<{ q: number | null }>('SELECT SUM(qty) AS q FROM inventory WHERE variant_id = ? AND slot_id = ?', [variantId, slot]).q ?? 0);
  const { createBody, newProductForm } = require('../lib/product-form');
  async function product(title: string, components: { variantId: string; quantity: number }[] = []) {
    const f = newProductForm(newId);
    f.title = title;
    f.categoryId = one<{ id: string }>('SELECT id FROM product_category WHERE delete_date IS NULL LIMIT 1').id;
    f.trackStock = true;
    f.variants[0].price = 5;
    f.variants[0].purchasedCost = 1;
    if (components.length) {
      f.variants[0].isComposite = true;
      f.variants[0].compositeVariants = components.map((c) => ({ ...c, title: '' }));
    }
    await ok('POST', '/api/product-v2', createBody(f));
    return one<{ id: string }>('SELECT v.id FROM product_variant v JOIN product p ON p.id = v.product_id WHERE p.title = ?', [title]).id;
  }
  let pos = '';
  let rice = '';
  let box = '';
  beforeAll(async () => {
    pos = (await as('panhara').posInfo(warehouseId)).posSlotId;
    rice = await product('Rice bag');
    box = await product('Rice gift box', [{ variantId: rice, quantity: 2 }]);
    await ok('POST', '/api/inventory/stock-in', { variantId: rice, slotId: pos, qty: 10, costPerUnit: 1 });
  });

  it('producing 3 boxes takes 2 rice bags each: 6 out, 3 in', async () => {
    const { planAndProduce } = require('../lib/production');
    await planAndProduce((m: string, p: string, b?: unknown) => ok(m, p, b), { variantId: box, qty: 3, slotId: pos, cost: 2 });
    expect([stock(rice, pos), stock(box, pos)]).toEqual([4, 3]);
  });

  it("refuses to produce without enough parts, with parts that don't match the recipe, or taking a negative amount", async () => {
    const { planAndProduce } = require('../lib/production');
    await expect(planAndProduce((m: string, p: string, b?: unknown) => ok(m, p, b), { variantId: box, qty: 5, slotId: pos, cost: 2 })).rejects.toThrow();
    const body = (rices: { slotId: string; qty: number }[]) => ({ composedVariant: { variantId: box, productLot: { costPerUnit: 2 }, qty: 1, slotId: pos }, componentVariants: [{ id: rice, stockSlots: rices }] });
    await expect(ok('POST', '/api/composition', body([{ slotId: pos, qty: 1 }]))).rejects.toThrow();
    await expect(ok('POST', '/api/composition', body([{ slotId: pos, qty: -2 }, { slotId: pos, qty: 4 }]))).rejects.toThrow();
    expect([stock(rice, pos), stock(box, pos)]).toEqual([4, 3]);
  });

  it('a replenishment sends stock to the other branch; only that branch receives it, never more than sent', async () => {
    // the second branch with its slot, and the cashier working there
    const branch = newId();
    const cols = sql.all("SELECT name FROM pragma_table_info('warehouse')", []).map((r) => String(r.name));
    const row: Record<string, unknown> = { id: branch, name: 'Branch 2', created_at: '2026-12-29 10:00:00' };
    const use = Object.keys(row).filter((k) => cols.includes(k));
    sql.run(`INSERT INTO warehouse (${use.join(',')}) VALUES (${use.map(() => '?').join(',')})`, use.map((k) => row[k]));
    const slot2 = newId();
    sql.run("INSERT INTO warehouse_slot (id, slot_name, warehouse_id, slot_status, created_at) VALUES (?, 'Shop', ?, 'ACTIVE', '2026-12-29 10:00:00')", [slot2, branch]);
    sql.run("UPDATE user_role SET permissions = json_set(permissions, '$.replenishment', 'create,read,update') WHERE role = 'Cashier'", []);

    const { repSaveBody } = require('../lib/replenishment');
    const created = await ok('POST', '/api/replenishment', repSaveBody({ id: '', fromWarehouseId: warehouseId, toWarehouseId: branch, lines: [{ variantId: rice, sentQty: 3, costPerUnit: 1 }] }));
    const repId = created.result?.id ?? created.result ?? one<{ replenish_id: string }>('SELECT replenish_id FROM replenishment ORDER BY created_at DESC LIMIT 1').replenish_id;
    const lot = one<{ lot_id: string }>('SELECT lot_id FROM inventory WHERE variant_id = ? AND slot_id = ? AND qty > 0 LIMIT 1', [rice, pos]).lot_id;
    await expect(ok('PUT', `/api/replenishment/${repId}/stock-picking-list`, [{ variantId: rice, slotId: pos, qty: -3, lotId: lot }])).rejects.toThrow();
    await ok('PUT', `/api/replenishment/${repId}/stock-picking-list`, [{ variantId: rice, slotId: pos, qty: 3, lotId: lot }]);
    await ok('PUT', `/api/replenishment/${repId}/approve`);
    expect(stock(rice, pos)).toBe(1);

    const item = one<{ replenish_items_id: string }>('SELECT replenish_items_id FROM replenishment_items WHERE replenish_id = ?', [repId]).replenish_items_id;
    const receive = (qty: number, slotId = slot2, user = 'sreymom') => ok('POST', '/api/replenishment/receive', { replenishmentId: repId, receivedItems: [{ replenishmentDetailId: item, slotId, qty, costPerUnit: 1 }] }, user);
    // the cashier still in the main branch can't receive what was sent to Branch 2
    await expect(receive(3)).rejects.toThrow();
    sql.run('UPDATE user SET warehouse_id = ? WHERE username = ?', [branch, 'sreymom']);
    try {
      await expect(receive(4)).rejects.toThrow(); // more than sent
      await expect(receive(1, pos)).rejects.toThrow(); // into the main branch's slot
      await receive(2);
      await receive(1);
      await expect(receive(1)).rejects.toThrow(); // all received
      expect(stock(rice, slot2)).toBe(3);
    } finally {
      sql.run('UPDATE user SET warehouse_id = ? WHERE username = ?', [warehouseId, 'sreymom']);
    }
  });
});

describe('generating tables', () => {
  it('goes on numbering after the tables there are, and never makes two with the same name', async () => {
    const api = as('panhara');
    const before = (await api.tables()).map((t) => t.table_name);
    await api.generateTables({ count: 3, default: { key: 'G', capacity: 4, section: '', shape: '' } });
    await api.generateTables({ count: 3, default: { key: 'G', capacity: 4, section: '', shape: '' } });
    const names = (await api.tables()).map((t) => t.table_name).filter((n) => !before.includes(n));
    expect(names.sort()).toEqual(['G-01', 'G-02', 'G-03', 'G-04', 'G-05', 'G-06']);
    const all = (await api.tables()).map((t) => t.table_name);
    expect(new Set(all).size).toBe(all.length);
    // adding or renaming one to a name that is taken is refused
    expect(await status('panhara', 'POST', '/api/table', { tableNumber: 'g-01', seatingCapacity: 4, section: 'Main', tableShape: 'square', features: [] })).toBe(409);
    const g2 = (await api.tables()).find((t) => t.table_name === 'G-02')!;
    expect(await status('panhara', 'PUT', '/api/table', { id: g2.id, tableNumber: 'G-01', seatingCapacity: 4, section: 'Main', tableShape: 'square', features: [] })).toBe(409);
  });
});

describe('asking for an order that is not there (a new retail sale checks first)', () => {
  it('answers 404 "not found", not a server error', async () => {
    expect(await status('sreymom', 'GET', `/api/pos/order/${newId()}`)).toBe(404);
  });
});

describe('kitchen tickets after Send to Kitchen', () => {
  /** Sends `qty` of a new plain dish order to the kitchen; returns how many tickets were queued for printing. */
  async function sendOne(): Promise<{ queued: number; categoryId: string }> {
    const api = as('dara');
    const product = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).find((p) => !p.modifiers?.length && Number(p.price) > 0)!;
    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product, qty: 2, options: [], note: '' }, newId);
    const order = (await api.table(table.id)).order!;
    const before = Number(one<{ n: number }>('SELECT COUNT(*) AS n FROM print_queue').n);
    await api.sendToKitchen(order.orderId, (order.items ?? []).map((l) => ({ orderDetailId: l.orderDetailId, fromStatus: 'pending' as const, toStatus: 'cooking' as const, qty: Number(l.qty) })));
    const after = Number(one<{ n: number }>('SELECT COUNT(*) AS n FROM print_queue').n);
    const categoryId = one<{ c: string }>('SELECT pc.category_id AS c FROM product_variant v JOIN product_categories pc ON pc.product_id = v.product_id WHERE v.id = ?', [product.variantId]).c;
    return { queued: after - before, categoryId };
  }
  const setPrinters = (printers: { id: string; name: string; printer_name: string; ip: string; port: number }[]) => {
    sql.run("DELETE FROM setting WHERE option = 'PRINT_SERVER' AND warehouse = ?", [warehouseId]);
    sql.run("INSERT INTO setting (option, value, warehouse) VALUES ('PRINT_SERVER', ?, ?)", [JSON.stringify({ print_server_ip: '', printers }), warehouseId]);
    sql.run('DELETE FROM warehouse_category_printer', []);
    sql.run('DELETE FROM warehouse_variant_printer', []);
  };

  it('a branch with one printer prints every dish there, with no category linked', async () => {
    setPrinters([{ id: 'p1', name: 'Kitchen', printer_name: 'Kitchen', ip: '192.168.1.50', port: 9100 }]);
    expect((await sendOne()).queued).toBe(1);
  });

  it('with two printers, a sub-category prints at its parent category\'s printer', async () => {
    setPrinters([
      { id: 'p1', name: 'Kitchen', printer_name: 'Kitchen', ip: '192.168.1.50', port: 9100 },
      { id: 'p2', name: 'Bar', printer_name: 'Bar', ip: '192.168.1.51', port: 9100 },
    ]);
    // no link at all: nothing is printed (which printer would it be?)
    const none = await sendOne();
    expect(none.queued).toBe(0);
    // link the dish's category's parent (made a parent here) to the kitchen printer
    const parent = newId();
    sql.run('INSERT INTO product_category (id, title, parent_id) VALUES (?, ?, NULL)', [parent, 'Food (test)']);
    sql.run('UPDATE product_category SET parent_id = ? WHERE id = ?', [parent, none.categoryId]);
    sql.run('INSERT INTO warehouse_category_printer (warehouse_id, category_id, printer_id) VALUES (?, ?, ?)', [warehouseId, parent, 'p1']);
    expect((await sendOne()).queued).toBe(1);
  });
});
