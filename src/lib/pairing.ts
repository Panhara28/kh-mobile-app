/**
 * Pairing another device with the shop's main device (the one that keeps the data, local/lan-host.ts). The main device
 * shows a QR code holding its address and pairing code; the other device scans it, or the staff type both in.
 * Pure, so it is tested in Node.
 */

/** The header another device sends its pairing code in (lower case, as the main device reads it). */
export const PAIR_HEADER = 'x-khpos-pair';

/** The port the main device answers on. */
export const LAN_PORT = 8787;

/** Letters and digits that can't be mixed up when typed from the screen (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

/** A new pairing code from random bytes (at least CODE_LENGTH of them). */
export function newPairingCode(randomBytes: Uint8Array): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[(randomBytes[i] ?? 0) % CODE_ALPHABET.length];
  return code;
}

/** Upper case, with the spaces and dashes people type between groups removed. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

/** `ABCD EFGH`, easier to read aloud. */
export function formatCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

/**
 * The main device's address from what staff typed: `192.168.1.20`, `192.168.1.20:8787` or a full `http://` address.
 * Null when it isn't one.
 */
export function normalizeAddress(input: string): string | null {
  let text = input.trim().replace(/\/+$/, '');
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!url.hostname || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null;
  const port = url.port || (/^https:/i.test(text) ? '' : String(LAN_PORT));
  return `${url.protocol}//${url.hostname}${port ? `:${port}` : ''}`;
}

export interface Pairing {
  url: string;
  code: string;
}

/** What the QR code holds. It opens the app's Devices screen too, if scanned with the phone's own camera. */
export function pairingLink(p: Pairing): string {
  return `khpos://devices?u=${encodeURIComponent(p.url)}&k=${encodeURIComponent(p.code)}`;
}

/** A scanned QR code, or null when it isn't a KH POS main device's. */
export function parsePairingLink(text: string): Pairing | null {
  const m = /^khpos:\/\/\/?devices\?(.*)$/i.exec(text.trim());
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  return pairingFrom(q.get('u'), q.get('k'));
}

/** Address and code checked together (from a scan, a link or typed in). */
export function pairingFrom(address: string | null | undefined, code: string | null | undefined): Pairing | null {
  const url = address ? normalizeAddress(address) : null;
  const c = code ? normalizeCode(code) : '';
  if (!url || c.length !== CODE_LENGTH || [...c].some((ch) => !CODE_ALPHABET.includes(ch))) return null;
  return { url, code: c };
}
