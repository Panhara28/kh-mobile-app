/**
 * Why a print failed, in words staff can act on. A print job goes from this device to kh-pos (on a paired device: the
 * shop's main device, over the Wi-Fi), and only that one opens the connection to the printer. So "can't reach the main
 * device" and "can't reach the printer" are different problems with different addresses.
 */
import { ApiError, type KhPosApi } from './api';
import { PHONE_ORIGIN } from './config';

export type PrintProblem =
  | { kind: 'mainDevice'; address: string } // the job never left this device
  | { kind: 'noAnswer'; address: string } // the main device is there but did not answer in time: it may have printed
  | { kind: 'printer'; address: string } // kh-pos could not connect to the printer
  | { kind: 'needsApp' } // kh-pos runs in Expo Go, which has no network printing
  | { kind: 'server' } // a kh-pos-v2 server out of reach
  | { kind: 'other'; message: string };

type PrintApi = Pick<KhPosApi, 'baseUrl' | 'onPhone' | 'ping'>;

/** kh-pos's own wording (core/lib/printing/network-printer.ts): "Printer <ip>:<port>: <reason>" or "... did not respond". */
const PRINTER_ERROR = /^Printer (\S+:\d+)(?:: ([^]*)| did not respond)$/;
const PING_MS = 3_000;

export async function printProblem(api: PrintApi, e: unknown): Promise<PrintProblem> {
  const message = e instanceof Error ? e.message : String(e);
  if (!(e instanceof ApiError)) return { kind: 'other', message };
  if (e.kind === 'network') {
    if (!api.onPhone) return { kind: 'server' };
    if (api.baseUrl === PHONE_ORIGIN) return { kind: 'other', message };
    const address = api.baseUrl.replace(/^https?:\/\//, '');
    return { kind: (await api.ping(PING_MS)) ? 'noAnswer' : 'mainDevice', address };
  }
  const m = PRINTER_ERROR.exec(message);
  if (!m) return { kind: 'other', message };
  // src/local/shims/net.js
  if (/needs the installed app/.test(m[2] ?? '')) return { kind: 'needsApp' };
  return { kind: 'printer', address: m[1]! };
}

/** The message to show for a failed print, in the staff member's language. */
export async function printErrorText(api: PrintApi, e: unknown, t: (key: string, params?: Record<string, string>) => string): Promise<string> {
  const p = await printProblem(api, e);
  switch (p.kind) {
    case 'mainDevice':
    case 'noAnswer':
    case 'printer':
      return t(`printError.${p.kind}`, { address: p.address });
    case 'needsApp':
      return t('sg.kq.noPrinting');
    case 'server':
      return t('errors.network');
    case 'other':
      return p.message;
  }
}
