import { invoicePreviewHtml, sampleInvoicePages } from './preview';

it('previews the chosen template with the sample order, without a server', () => {
  const ctx = { settings: [{ option: 'EXCHANGE_RATE', value: '4100' }], currencyCode: 'USD', userFullname: 'Owner' };
  const def = invoicePreviewHtml('default,My Shop, ,0 0 0 0,0,0,0', ctx);
  expect(def).toContain('My Shop');
  expect(def).toContain('Grand Total');
  expect(def).toContain('$20.00'); // 10 + 15 - 5 discount
  expect(def).toContain('width:280px');
  const i = invoicePreviewHtml('template-i,My Shop, ,0 0 0 0,0,0,0', ctx);
  expect(i).toContain('G.Total');
  expect(i).not.toContain('undefined');
});

it('the print test is the sample invoice as edited, a whole page for the printer', () => {
  const ctx = { settings: [{ option: 'EXCHANGE_RATE', value: '4000' }], currencyCode: 'KHR', userFullname: 'Owner' };
  const pages = sampleInvoicePages('default,Test Shop, ,0 0 0 0,0,0,0,amount,amount,2', ctx);
  expect(pages).toHaveLength(2); // receipt count per checkout
  expect(pages[0]).toMatch(/^<!DOCTYPE html>/);
  expect(pages[0]).toContain('Test Shop');
  expect(pages[0]).toContain('80,000<span class="riel">៛</span>'); // the sample's $20 at the store's rate, the sign printed larger
  expect(pages[0]).not.toContain('box-shadow'); // the preview's grey paper isn't printed
});

it('names the printer after the cashier, in every template', () => {
  const ctx = { settings: [{ option: 'EXCHANGE_RATE', value: '4100' }], currencyCode: 'USD', printerName: 'Bar & Cashier' };
  for (const name of ['default', 'template-i', 'template-ch', 'template-funbeerking']) {
    const value = `${name},My Shop, ,0 0 0 0,0,0,0`;
    expect(sampleInvoicePages(value, ctx)[0]).toContain('John Doe (Bar &amp; Cashier)');
    // the print dialog: no printer chosen in the app, so only the cashier
    expect(sampleInvoicePages(value, { ...ctx, printerName: null })[0]).not.toContain('John Doe (');
  }
});
