/**
 * A new restaurant as the owner sets it up on the main tablet (register, menu import, tables, shift), then an order
 * paid at the table: in dollars, in riel, and in a riel store.
 */
import { dishTitle } from '../lib/menu';
import { KhPosApi } from '../lib/api';
import { addToTable } from '../lib/order';
import { setPaymentAmount, toCheckoutPayments } from '../lib/payment';
import { nodeDriver } from './journey';
import { migrate } from './migrate';
import { dispatch, localFetch } from './server';
import { importMenu } from './menu-import/run';
import type { SqlDriver } from './driver';
import { invoicePages, type TemplateOrder } from '../lib/receipt-templates';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../core/db/db';

declare const require: (m: string) => any;
jest.setTimeout(180_000);
const newId = () => require('node:crypto').randomUUID() as string;
let sql: SqlDriver;
let token = '';
let warehouseId = '';
const api = new KhPosApi('http://phone.local', () => token, localFetch as unknown as typeof fetch);

beforeAll(async () => {
  sql = nodeDriver(new (require('node:sqlite').DatabaseSync)(':memory:'));
  migrate(sql, migrations as { name: string; sql: string }[]);
  setDriver(sql);
  await api.call('POST', '/api/user/first-user', { ownerName: 'Owner', warehouseName: 'Restaurant', address: 'PP', phoneNumber: '012345678', userName: 'owner', password: '123123' });
  token = await api.login('owner', '123123');
  warehouseId = (await api.me()).currentWarehouseId!;
  await importMenu(
    { sql, dispatch: (path, init) => dispatch(path, init), tx: (fn) => createDb().tx(() => fn()), newId, now: () => '2026-12-29 10:00:00' },
    { authorization: `Bearer ${token}`, warehouseId },
  );
  // the setup wizard's last step (store type restaurant, currency, payment, printers, tables confirmed)
  sql.run("UPDATE setting SET value = json_set(value, '$.completedAt', '2026-12-29 09:00:00') WHERE option = 'SETUP'", []);
  // as the setup's last step does for a store with no stock (core/classes/setup.ts complete())
  sql.run("UPDATE setting SET value = json_set(value, '$.onlyInStock', json('false')) WHERE option = 'PRODUCT_MENU'", []);
  await api.generateTables({ count: 10, default: { key: 'T', capacity: 4, section: '', shape: '' } });
  await api.openShift({ openedCashUsd: 0, openedCashKhr: 0, exchangeRate: 4100 });
});

async function payAtTable(currency: 'USD' | 'KHR', payIn: 'USD' | 'KHR') {
  const menu = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).filter((p) => p.price != null && Number(p.price) > 0);
  expect(menu.length).toBeGreaterThan(3);
  const table = (await api.tables()).find((t) => !t.order)!;
  for (const p of menu.slice(0, 3)) await addToTable(api, { table: await api.table(table.id), warehouseId, product: p, qty: 2, options: [], note: '' }, newId);
  const order = (await api.table(table.id)).order!;
  await api.sendToKitchen(order.orderId, (order.items ?? []).map((l) => ({ orderDetailId: l.orderDetailId, fromStatus: 'pending' as const, toStatus: 'cooking' as const, qty: Number(l.qty) })));
  const fresh = (await api.table(table.id)).order!;
  const total = (fresh.items ?? []).filter((l) => Number(l.qty) > 0).reduce((a, l) => a + Number(l.totalAmount), 0);
  const methods = await api.paymentMethods();
  const cash = methods.find((m) => /cash/i.test(m.method ?? ''))!;
  const rate = 4100;
  const amount = payIn === currency ? total : currency === 'USD' ? total * rate : total / rate;
  const shown = payIn === 'KHR' ? String(Math.ceil(amount / 100) * 100) : String(Math.ceil(amount * 100) / 100);
  const ctx = { branchCurrency: currency, exchangeRate: rate };
  // as the payment sheet does: the amount typed in the line's currency, converted to the store's
  const draft = setPaymentAmount({ paymentMethod: cash.method_id, currency: payIn, amount: '', amountUsd: '' }, shown, ctx);
  const payments = toCheckoutPayments([draft], total, ctx);
  const { posSlotId } = await api.posInfo(warehouseId);
  await api.checkout(fresh.orderId, { slotId: posSlotId, payments });
  expect(sql.all('SELECT order_status FROM customer_order WHERE order_id = ?', [fresh.orderId])[0]!.order_status).toBe('COMPLETED');
  return { orderId: fresh.orderId, total };
}

const settingRows = () => sql.all('SELECT option, value FROM setting', []) as { option: string; value: string }[];

it('the printed receipt is kh-pos web\'s invoice template, from the paid order', async () => {
  const currency = (settingRows().find((s) => s.option === 'CURRENCY')?.value ?? 'USD') as 'USD' | 'KHR';
  const { orderId, total } = await payAtTable(currency, currency);
  const order = (await api.orderDetail(orderId)) as unknown as TemplateOrder;
  const invoice = settingRows().find((s) => s.option === 'INVOICE_RECEIPT')?.value ?? '';
  const withTemplate = (name: string, copies = '1') => {
    const p = (invoice || 'default, , ,0 0 0 0,0,0,0').split(',');
    p[0] = name;
    while (p.length < 10) p.push('');
    p[9] = copies;
    return settingRows().map((s) => (s.option === 'INVOICE_RECEIPT' ? { ...s, value: p.join(',') } : s)).concat(invoice ? [] : [{ option: 'INVOICE_RECEIPT', value: p.join(',') }]);
  };
  const ctx = (name: string, copies?: string) => ({ settings: withTemplate(name, copies), currencyCode: currency, userFullname: 'Owner', warehouseName: 'Restaurant' });
  const money = currency === 'KHR' ? `${new Intl.NumberFormat('km-KH').format(total)}<span class="riel">៛</span>` : `$${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(total)}`;
  const titles = order.orderDetail.map((l) => String(l.title));
  expect(titles.length).toBe(3);

  const def = invoicePages(order, ctx('default'));
  expect(def).toHaveLength(1);
  const page = def[0]!;
  expect(page).toContain('<!DOCTYPE html>');
  expect(page).toContain('.print_table'); // printing.css inlined
  expect(page).not.toContain('70mm'); // fills the printable width the printer's renderer lays it out at
  expect(page).toContain('body{padding:0 4px}');
  expect(page).toContain('class="receipt-head"');
  for (const label of ['វិក្កយបត្រ', 'Invoice No', 'Cashier', 'Grand Total', 'Received Total', 'Change', 'Thanks, Please come again!', 'Payment Method:']) expect(page).toContain(label);
  // dish names without a placeholder variant ("(default)")
  for (const title of titles) expect(page).toContain(dishTitle(title).replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  expect(page).not.toContain('(default)');
  expect(page).toContain(money);
  expect(page).not.toContain('Not Paid');
  expect(page).not.toContain('undefined');
  expect(page).not.toContain('NaN');
  expect(page).not.toContain('<img'); // no logo set

  const i = invoicePages(order, ctx('template-i'))[0]!;
  for (const label of ['តុលេខ', 'អ្នកលក់', 'G.Total', 'ទទួល', 'លុយអាប់', 'អរគុណ']) expect(i).toContain(label);
  expect(i).toContain(`$${total.toFixed(2)}`);
  const ch = invoicePages(order, ctx('template-ch'))[0]!;
  expect(ch).toContain(`G.Total: $${total.toFixed(2)}`);
  expect(ch).toContain(' R');
  const fb = invoicePages(order, ctx('template-funbeerking'))[0]!;
  for (const label of ['Time In', 'Time Out', 'Discount Total', 'Grand Total']) expect(fb).toContain(label);
  // the title and the branch name, once each; once only when they are the same name
  const named = (title: string, branch: string) => {
    const c = ctx('template-funbeerking');
    const settings = c.settings.map((s) => (s.option === 'INVOICE_RECEIPT' ? { ...s, value: s.value.split(',').map((v, n) => (n === 1 ? title : v)).join(',') } : s));
    return invoicePages(order, { ...c, settings, warehouseName: branch })[0]!;
  };
  const count = (html: string, text: string) => html.split(text).length - 1;
  expect(count(named('Kompot Restaurant', 'Kompot Restaurant'), 'Kompot Restaurant')).toBe(1);
  expect(count(named('Kompot Restaurant', ' kompot  restaurant '), 'ompot')).toBe(1);
  const both = named('Kompot Group', 'Kompot Riverside');
  expect([count(both, 'Kompot Group'), count(both, 'Kompot Riverside')]).toEqual([1, 1]);
  for (const html of [i, ch, fb]) {
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('NaN');
  }
  // the shop's QR code, in the middle at the end of every template; none when it isn't set
  const qr = 'data:image/png;base64,iVBORw0KGgo=';
  for (const name of ['default', 'template-i', 'template-ch', 'template-funbeerking']) {
    const withQr = invoicePages(order, { ...ctx(name), qrImage: qr })[0]!;
    expect(withQr).toContain(`<div class="receipt-qr"><img src="${qr}" alt=""/><div class="receipt-qr-caption">https://bongit.io</div><div class="receipt-qr-powered">Powered by BongIT</div></div></body>`);
    expect(invoicePages(order, ctx(name))[0]).not.toContain('<div class="receipt-qr">');
    expect(invoicePages(order, ctx(name))[0]).not.toContain('<div class="receipt-qr-caption">');
  }
  expect(invoicePages(order, ctx('default'))[0]).toContain('.receipt-qr{width:100%;text-align:center');
  // from the setting itself when no printable copy was made
  const viaSetting = ctx('template-funbeerking');
  expect(invoicePages(order, { ...viaSetting, settings: [...viaSetting.settings.filter((s) => s.option !== 'QR_CODE'), { option: 'QR_CODE', value: 'https://x/qr.png' }] })[0]).toContain('<img src="https://x/qr.png"');
  // an unknown template prints the Default one; "receipt count per checkout" copies
  expect(invoicePages(order, ctx('gone'))[0]).toContain('Grand Total');
  expect(invoicePages(order, ctx('default', '2'))).toHaveLength(2);
});

it('dollar store, paid in dollars', () => payAtTable('USD', 'USD'));
it('dollar store, paid in riel', () => payAtTable('USD', 'KHR'));
it('riel store, paid in riel', async () => {
  sql.run("UPDATE setting SET value = 'KHR' WHERE option = 'CURRENCY'", []);
  await payAtTable('KHR', 'KHR');
});
it('riel store, paid in dollars', async () => {
  sql.run("UPDATE setting SET value = 'KHR' WHERE option = 'CURRENCY'", []);
  await payAtTable('KHR', 'USD');
});

it('a waiter prints the bill (not paid) and can\'t take payment; the cashier checks out and the invoice is paid', async () => {
  sql.run("UPDATE setting SET value = 'USD' WHERE option = 'CURRENCY'", []);
  const created = '2026-12-29 09:00:00';
  const role = (name: string, permissions: Record<string, string>) => {
    const id = newId();
    sql.run('INSERT INTO user_role (id, role, is_default, permissions, created_at) VALUES (?,?,0,?,?)', [id, name, JSON.stringify(permissions), created]);
    return id;
  };
  const waiterRole = role('Service', { restaurant: 'read,create,update', 'order-preparation': 'read,create,update' });
  const cashierRole = role('Cashier', { order: 'create,read,update', shift: 'create,read,update', restaurant: 'read,update,create', 'order-preparation': 'create,read,update' });
  for (const [username, roleId] of [['waiter1', waiterRole], ['cashier1', cashierRole]] as const) {
    await api.call('POST', '/api/user', { username, password: '123123', fullname: username, phoneNumber: '012000000', profile: '', roleId, warehouseId });
  }
  const owner = token;
  token = await api.login('waiter1', '123123');
  const menu = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).filter((p) => Number(p.price) > 0);
  const table = (await api.tables()).find((t) => !t.order)!;
  await addToTable(api, { table: await api.table(table.id), warehouseId, product: menu[0]!, qty: 1, options: [], note: '' }, newId);
  const order = (await api.table(table.id)).order!;
  await api.sendToKitchen(order.orderId, (order.items ?? []).map((l) => ({ orderDetailId: l.orderDetailId, fromStatus: 'pending' as const, toStatus: 'cooking' as const, qty: Number(l.qty) })));

  // Print bill: counted on the order, and the bill says it isn't paid
  await api.call('POST', `/api/pos/order/${order.orderId}/print`, {});
  expect(sql.all('SELECT print_time FROM customer_order WHERE order_id = ?', [order.orderId])[0]!.print_time).toBe(1);
  const ctx = { settings: settingRows(), currencyCode: 'USD', userFullname: 'waiter1' };
  const bill = invoicePages((await api.orderDetail(order.orderId)) as unknown as TemplateOrder, ctx)[0]!;
  expect(bill).toContain('Payment Method: Not Paid');
  expect(bill).not.toContain('Received Total'); // ends at the Grand Total
  expect(bill.match(/Not Paid/g)).toHaveLength(1);
  // the Grand Total's label and both amounts on one row
  expect(bill.replace(/<span class="riel">៛<\/span>/g, '៛')).toMatch(/<tr class="border_dot_t"><td[^>]*>Grand Total<\/td><td[^>]*>[^<]+<\/td><td[^>]*>[^<]+<\/td><\/tr>/);
  expect(bill).not.toContain('Re-Print Invoice');

  // the waiter can't take the payment
  const { posSlotId } = await api.posInfo(warehouseId);
  const total = Number(menu[0]!.price);
  const payments = toCheckoutPayments([setPaymentAmount({ paymentMethod: (await api.paymentMethods())[0]!.method_id, currency: 'USD', amount: '', amountUsd: '' }, String(total), { branchCurrency: 'USD', exchangeRate: 4100 })], total, { branchCurrency: 'USD', exchangeRate: 4100 });
  await expect(api.checkout(order.orderId, { slotId: posSlotId, payments })).rejects.toMatchObject({ status: 403 });
  expect(sql.all('SELECT order_status FROM customer_order WHERE order_id = ?', [order.orderId])[0]!.order_status).toBe('DRAFT');

  // the cashier does, and the invoice is the paid one
  token = await api.login('cashier1', '123123');
  await api.checkout(order.orderId, { slotId: posSlotId, payments });
  const paid = invoicePages((await api.orderDetail(order.orderId)) as unknown as TemplateOrder, ctx)[0]!;
  expect(paid).toContain('Received Total');
  expect(paid).not.toContain('Not Paid');
  expect(paid).not.toContain('Re-Print Invoice');
  token = owner;
});
