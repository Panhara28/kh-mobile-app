/**
 * Send to Kitchen end to end on the phone's kh-pos: the dish's category is linked to a network printer in the
 * category screen's way (PUT /api/category), the ticket is queued, and the print worker sends it to the printer
 * (a TCP server on this computer standing in for a 9100 printer).
 */
import { KhPosApi } from '../lib/api';
import { addToTable } from '../lib/order';
import { DEMO_PASSWORD, seedDemoRestaurant } from './demo-seed';
import { nodeDriver } from './journey';
import { migrate } from './migrate';
import { localFetch } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../core/db/db';
// @ts-ignore generated
import { processKitchenQueue } from '../../core/lib/printing/kitchen-queue';

declare const require: (m: string) => any;
jest.setTimeout(120_000);
// the app draws printouts in a WebView (metro.config.js swaps this file); here a plain white strip stands in for it
jest.mock('../../core/lib/printing/render', () => require('./printing/render'));
require('./printing/render').setRenderHost((job: { widthDots: number; resolve: (b: unknown) => void }) =>
  job.resolve({ width: job.widthDots, height: 24, bits: new Uint8Array((job.widthDots / 8) * 24).fill(0x0f) }),
);
const net = require('node:net');
const newId = () => require('node:crypto').randomUUID() as string;

it('prints the ticket on the printer linked to the dish\'s category', async () => {
  const received: Uint8Array[] = [];
  const printer = net.createServer((s: any) => s.on('data', (d: Uint8Array) => received.push(d)));
  await new Promise<void>((r) => printer.listen(0, '127.0.0.1', r));
  const port = printer.address().port as number;
  try {
    const sql = nodeDriver(new (require('node:sqlite').DatabaseSync)(':memory:'));
    migrate(sql, migrations as { name: string; sql: string }[]);
    setDriver(sql);
    await seedDemoRestaurant({ fetch: localFetch as never, sql, newId });
    let token: string | null = null;
    const api = new KhPosApi('http://phone.local', () => token, localFetch as unknown as typeof fetch);
    token = await api.login('panhara', DEMO_PASSWORD);
    const warehouseId = (await api.me()).currentWarehouseId!;

    // two printers (so no "only printer" shortcut), the dish's category linked to the second through the category form
    const setting = { print_server_ip: '', group_by: 'ITEM', printers: [
      { id: 'bar', name: 'Bar', printer_name: 'Bar', ip: '127.0.0.2', port: 1 },
      { id: 'kitchen', name: 'Kitchen', printer_name: 'Kitchen', ip: '127.0.0.1', port },
    ] };
    sql.run("DELETE FROM setting WHERE option = 'PRINT_SERVER' AND warehouse = ?", [warehouseId]);
    sql.run("INSERT INTO setting (option, value, warehouse) VALUES ('PRINT_SERVER', ?, ?)", [JSON.stringify(setting), warehouseId]);
    const product = (await api.menu({ warehouse: warehouseId, limit: 100, offset: 0 })).find((p) => !p.modifiers?.length && Number(p.price) > 0)!;
    const cat = sql.all('SELECT c.id, c.title, c.parent_id FROM product_variant v JOIN product_categories pc ON pc.product_id = v.product_id JOIN product_category c ON c.id = pc.category_id WHERE v.id = ?', [product.variantId])[0] as { id: string; title: string; parent_id: string | null };
    await api.call('PUT', '/api/category', { id: cat.id, title: cat.title, parentId: cat.parent_id, imageUrl: '', printerId: 'kitchen' });

    const table = (await api.tables()).find((t) => !t.order)!;
    await addToTable(api, { table, warehouseId, product, qty: 2, options: [], note: '' }, newId);
    const order = (await api.table(table.id)).order!;
    await api.sendToKitchen(order.orderId, (order.items ?? []).map((l) => ({ orderDetailId: l.orderDetailId, fromStatus: 'pending' as const, toStatus: 'cooking' as const, qty: Number(l.qty) })));
    expect(Number((sql.all('SELECT COUNT(*) AS n FROM print_queue', [])[0] as { n: number }).n)).toBe(1);

    const printed = await processKitchenQueue(createDb());
    await new Promise((r) => setTimeout(r, 300));
    expect(printed).toBe(1);
    expect(received.reduce((a, d) => a + d.length, 0)).toBeGreaterThan(50);
    expect(Number((sql.all('SELECT COUNT(*) AS n FROM print_queue', [])[0] as { n: number }).n)).toBe(0);
  } finally {
    printer.close();
  }
});

it('prints a receipt on the receipt printer, by its id (no print dialog)', async () => {
  const received: Uint8Array[] = [];
  const printer = net.createServer((s: any) => s.on('data', (d: Uint8Array) => received.push(d)));
  await new Promise<void>((r) => printer.listen(0, '127.0.0.1', r));
  const port = printer.address().port as number;
  try {
    let token: string | null = null;
    const api = new KhPosApi('http://phone.local', () => token, localFetch as unknown as typeof fetch);
    token = await api.login('sreymom', DEMO_PASSWORD); // the cashier
    const warehouseId = (await api.me()).currentWarehouseId!;
    const db = (await import('../../core/db/db')) as { createDb: () => { exec: (q: string, a: unknown[]) => Promise<number> } };
    await db.createDb().exec("UPDATE setting SET value = ? WHERE option = 'PRINT_SERVER' AND warehouse = ?", [
      JSON.stringify({ print_server_ip: '', group_by: 'ITEM', receipt_printer_id: 'cashier', printers: [{ id: 'cashier', name: 'Cashier', printer_name: 'Cashier', ip: '127.0.0.1', port }] }),
      warehouseId,
    ]);
    const { receiptHtml } = require('../lib/receipt');
    const html = receiptHtml(
      { invoiceNo: '2026122900001', tableName: 'T-01', cashier: 'Sreymom', paidAt: '2026-12-29 12:00', lines: [{ qty: 2, title: 'Fried rice', extras: [], total: 8000 }], discount: 0, total: 8000, payments: [{ method: 'Cash', amount: 10000, currency: 'KHR' }], change: 2000, currency: 'KHR', exchangeRate: 4100, offline: false },
      { title: 'Receipt', invoice: 'Invoice', table: 'Table', cashier: 'Cashier', guests: 'Guests', date: 'Date', total: 'Total', discount: 'Discount', paid: 'Paid', change: 'Change', thanks: 'Thank you', notSent: 'Not sent' },
    );
    await api.call('POST', '/api/print', { content: [html], printer_info: { id: 'cashier' } });
    await new Promise((r) => setTimeout(r, 300));
    expect(received.reduce((a, d) => a + d.length, 0)).toBeGreaterThan(50);
  } finally {
    printer.close();
  }
});
