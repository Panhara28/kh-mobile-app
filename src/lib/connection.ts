/**
 * Where this device's kh-pos is, chosen on the device (Devices screen) and kept across restarts:
 * - `own`: this device keeps the data itself (src/local). It may also be the shop's **main device**, answering the
 *   other devices over the Wi-Fi (`host`, local/lan-host.ts).
 * - `main`: another device in the shop keeps the data; this one connects to it with its address and pairing code.
 * - `server`: a kh-pos-v2 server, fixed when the app is built (EXPO_PUBLIC_KHPOS_MODE=server). Not changeable here.
 */
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { KHPOS_MODE, KHPOS_URL } from './config';
import type { Pairing } from './pairing';

export type Connection = { kind: 'own' } | ({ kind: 'main' } & Pairing) | { kind: 'server'; url: string };

export interface HostSettings {
  /** This device answers the shop's other devices. */
  enabled: boolean;
  /** The pairing code they must send; made once, changed only on request. */
  code: string;
}

const CONNECTION_KEY = 'khpos_connection';
const HOST_KEY = 'khpos_main_device';

function read<T>(key: string): T | null {
  try {
    const text = SecureStore.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function loadConnection(): Connection {
  if (KHPOS_MODE === 'server') return { kind: 'server', url: KHPOS_URL };
  const saved = read<Connection>(CONNECTION_KEY);
  return saved?.kind === 'main' && saved.url && saved.code ? saved : { kind: 'own' };
}

let connection: Connection | null = null;
let host: HostSettings | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const changed = () => listeners.forEach((l) => l());

export function getConnection(): Connection {
  return (connection ??= loadConnection());
}

/** Saves where kh-pos is. Callers clear what the device kept of the old one first (session.switchConnection). */
export function saveConnection(c: Connection): void {
  if (c.kind === 'server') return;
  SecureStore.setItem(CONNECTION_KEY, JSON.stringify(c));
  connection = c;
  changed();
}

export function getHostSettings(): HostSettings {
  return (host ??= read<HostSettings>(HOST_KEY) ?? { enabled: false, code: '' });
}

export function saveHostSettings(h: HostSettings): void {
  SecureStore.setItem(HOST_KEY, JSON.stringify(h));
  host = h;
  changed();
}

export const useConnection = (): Connection => useSyncExternalStore(subscribe, getConnection);
export const useHostSettings = (): HostSettings => useSyncExternalStore(subscribe, getHostSettings);

/** This device keeps the data itself (kh-pos runs here). */
export const usesOwnData = (c: Connection = getConnection()): boolean => c.kind === 'own';
