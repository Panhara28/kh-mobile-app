import type { KhPosApi } from './api';
import { invoicePagesOf, printerLabel } from './print-invoice';
import { sampleOrder } from './receipt-templates/preview';

jest.mock('./print', () => ({ printReceipt: jest.fn() }));

const printers = [
  { id: 'bar', name: 'Bar', printer_name: 'XP-58', ip: '10.0.0.8', port: 9100 },
  { id: 'till', name: 'Cashier Printer', printer_name: 'XP-80C', ip: '10.0.0.9', port: 9100 },
];
const job = (printServer: object) => ({
  api: { orderDetail: async () => sampleOrder() } as unknown as KhPosApi,
  settings: [{ option: 'PRINT_SERVER', value: JSON.stringify(printServer), warehouse: 'w1' }],
  warehouseId: 'w1',
  user: null,
  currency: 'USD',
});

it('the invoice names the printer chosen for receipts, next to who took the payment', async () => {
  const [page] = await invoicePagesOf(job({ printers, receipt_printer_id: 'till' }), 'o1', false);
  expect(page).toContain('John Doe (Cashier Printer)');
  const [first] = await invoicePagesOf(job({ printers }), 'o1', false); // none chosen: it goes to the first one
  expect(first).toContain('John Doe (Bar)');
});

it('with no printer set up, only the cashier', async () => {
  const [page] = await invoicePagesOf(job({ printers: [] }), 'o1', false);
  expect(page).toContain('John Doe');
  expect(page).not.toContain('John Doe (');
});

it('uses the device name when the printer has no name, never its address', () => {
  expect(printerLabel({ ...printers[1]!, name: '' })).toBe('XP-80C');
  expect(printerLabel({ ...printers[1]!, name: '', printer_name: '' })).toBeNull();
});
