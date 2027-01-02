import { Buffer } from 'buffer';
import { createInstance } from 'i18next';
// @ts-ignore generated
import { checkNetworkPrinter, sendToNetworkPrinter } from '../../core/lib/printing/network-printer';
import en from '../i18n/en.json';
import km from '../i18n/km.json';
import { ApiError, KhPosApi } from './api';
import { PHONE_ORIGIN } from './config';
import { printErrorText, printProblem } from './print-error';

declare const require: (m: string) => any;

const MAIN = 'http://10.1.2.3:8787';
const answer = (status: number, json: unknown) => (async () => ({ ok: status < 300, status, json: async () => json })) as unknown as typeof fetch;
const unreachable = (async () => {
  throw new Error('fetch failed: java.net.ConnectException: Failed to connect to /10.1.2.3:8787');
}) as unknown as typeof fetch;
const paired = (f: typeof fetch, timeoutMs = 20_000) => new KhPosApi(MAIN, () => null, f, timeoutMs, true);
const print = (api: KhPosApi) => api.call('POST', '/api/print', { content: ['x'] }).then(() => Promise.reject(new Error('printed')), (e: unknown) => e);

/** A port on this computer nothing listens on. */
async function closedPort(): Promise<number> {
  const s = require('node:net').createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const { port } = s.address() as { port: number };
  await new Promise((r) => s.close(r));
  return port;
}

async function translator(lng: 'en' | 'km') {
  const i18n = createInstance();
  await i18n.init({ lng, resources: { en: { translation: en }, km: { translation: km } }, interpolation: { escapeValue: false } });
  return (key: string, params?: Record<string, string>) => i18n.t(key, params ?? {}) as string;
}

describe('why a print failed', () => {
  it('the main device is out of reach: says so with its address, not the raw Android error', async () => {
    const api = paired(unreachable);
    const e = await print(api);
    expect(await printProblem(api, e)).toEqual({ kind: 'mainDevice', address: '10.1.2.3:8787' });
    for (const lng of ['en', 'km'] as const) {
      const text = await printErrorText(api, e, await translator(lng));
      expect(text).toContain('10.1.2.3:8787');
      expect(text).not.toMatch(/java|fetch failed|printError/);
    }
  });

  it("the main device can't reach the printer: says so with the printer's address (kh-pos's own errors)", async () => {
    const port = await closedPort();
    for (const attempt of [() => sendToNetworkPrinter('127.0.0.1', port, Buffer.from('x')), () => checkNetworkPrinter('127.0.0.1', port)]) {
      const message = await attempt().then(() => '', (e: Error) => e.message);
      const api = paired(answer(502, { success: false, error: message }));
      const e = await print(api);
      expect(await printProblem(api, e)).toEqual({ kind: 'printer', address: `127.0.0.1:${port}` });
      for (const lng of ['en', 'km'] as const) {
        const text = await printErrorText(api, e, await translator(lng));
        expect(text).toContain(`127.0.0.1:${port}`);
        expect(text).not.toMatch(/ECONNREFUSED|printError/);
      }
    }
  });

  it('a printer that does not respond is the printer, on the main device itself too', async () => {
    const api = new KhPosApi(PHONE_ORIGIN, () => null, answer(502, { success: false, error: 'Printer 10.1.2.9:9100 did not respond' }));
    expect(await printProblem(api, await print(api))).toEqual({ kind: 'printer', address: '10.1.2.9:9100' });
  });

  it('a lost answer from a main device that is there is not called unreachable: it may have printed', async () => {
    const f = (async (url: string) => {
      if (url.endsWith('/api/print')) throw new Error('Aborted');
      return { ok: false, status: 401, json: async () => ({}) };
    }) as unknown as typeof fetch;
    const api = paired(f);
    expect(await printProblem(api, await print(api))).toEqual({ kind: 'noAnswer', address: '10.1.2.3:8787' });
  });

  it('keeps other errors, and tells Expo Go and a kh-pos server apart', async () => {
    const api = paired(answer(200, {}));
    expect(await printProblem(api, new ApiError('server', 502, 'Nothing to print'))).toEqual({ kind: 'other', message: 'Nothing to print' });
    expect(await printProblem(api, new ApiError('server', 502, 'Printer 10.1.2.9:9100: Printing to a network printer needs the installed app (not Expo Go)'))).toEqual({ kind: 'needsApp' });
    const server = new KhPosApi('http://10.1.2.4:3001', () => null, unreachable);
    expect(await printProblem(server, await print(server))).toEqual({ kind: 'server' });
  });
});
