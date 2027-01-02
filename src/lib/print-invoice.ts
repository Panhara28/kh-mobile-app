/**
 * Printing an order's invoice (kh-pos web's invoice templates, see receipt-templates/): on the receipt printer of
 * Settings → Print Server, or with none, through the tablet's print dialog.
 *
 * kh-pos web's flow (restaurant-summary.tsx "Print bill", restaurant-checkout.tsx): before payment the waiter prints
 * the bill for the customer (POST /api/pos/order/:id/print counts it, the bill says "Not Paid", one copy); the cashier
 * takes the payment and the paid invoice prints, "receipt count per checkout" times.
 */
import type { KhPosApi, Setting, StaffUser } from './api';
import { printReceipt } from './print';
import { invoicePages, type TemplateOrder } from './receipt-templates';
import { pickSetting } from './settings';
import { parsePrintServer, receiptPrinterOf, type ServerPrinter } from './settings-general';

type Rows = (Setting & { warehouse?: string | null })[];

export interface InvoiceJob {
  api: KhPosApi;
  settings: Rows;
  warehouseId: string;
  user: StaffUser | null | undefined;
  currency: string;
}

export const receiptPrinterIn = (settings: Rows, warehouseId: string): ServerPrinter | null =>
  receiptPrinterOf(parsePrintServer(pickSetting(settings, 'PRINT_SERVER', warehouseId) ?? ''));

/** The printer's name as it prints on the receipt (never its address). */
export const printerLabel = (p: ServerPrinter | null | undefined): string | null => p?.name?.trim() || p?.printer_name?.trim() || null;

/** The pages of an order's invoice as kh-pos has the order now. `bill`: before payment, one copy. */
export async function invoicePagesOf(job: InvoiceJob, orderId: string, bill: boolean): Promise<string[]> {
  const order = (await job.api.orderDetail(orderId)) as unknown as TemplateOrder;
  const settings = ['INVOICE_RECEIPT', 'EXCHANGE_RATE', 'RTB', 'QR_CODE'].map((option) => ({ option, value: pickSetting(job.settings, option, job.warehouseId) }));
  const qr = settings.find((s) => s.option === 'QR_CODE')?.value;
  const pages = invoicePages(order, {
    settings,
    currencyCode: job.currency,
    userFullname: job.user?.fullname ?? null,
    printerName: printerLabel(receiptPrinterIn(job.settings, job.warehouseId)),
    warehouseName: job.user?.warehouse?.name ?? null,
    qrImage: qr ? await printableImage(qr) : null,
  });
  return bill ? pages.slice(0, 1) : pages;
}

/** Sends pages to the printer; with no receipt printer, opens the print dialog. Returns the printer's name, or null for the dialog. */
export async function printPages(job: InvoiceJob, pages: string[]): Promise<string | null> {
  const printer = receiptPrinterIn(job.settings, job.warehouseId);
  if (!printer) {
    await printReceipt(pages[0]!); // the dialog has its own copies count
    return null;
  }
  await job.api.call('POST', '/api/print', { content: pages, printer_info: { id: printer.id, ip: printer.ip, port: printer.port } });
  return printer.name || printer.ip;
}

/** Print bill: the customer's bill before payment, counted on the order (the table shows it was printed). */
export async function printBill(job: InvoiceJob, orderId: string): Promise<string | null> {
  await job.api.call('POST', `/api/pos/order/${encodeURIComponent(orderId)}/print`, {});
  return printPages(job, await invoicePagesOf(job, orderId, true));
}

/**
 * A picture the printer's page can show: one kept on the phone (file://) is put in the page itself (a data: address),
 * as the page is drawn without access to the phone's files. A web address is kept; one that can't be read is left out.
 */
export async function printableImage(uri: string): Promise<string | null> {
  if (!uri.startsWith('file:')) return uri;
  const type = /\.jpe?g$/i.test(uri) ? 'image/jpeg' : /\.webp$/i.test(uri) ? 'image/webp' : 'image/png';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- phone only (not in the web build or tests)
    const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
    const b64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
    return `data:${type};base64,${b64}`;
  } catch {
    return null;
  }
}
