/**
 * The main device: this device's kh-pos (its own database) answers the shop's other devices over the Wi-Fi, on
 * LAN_PORT. Only in the installed app (react-native-tcp-socket is not in Expo Go). What is answered is in
 * lan-handler.ts; this file is the socket around it.
 */
import { Buffer } from 'buffer';
import * as FileSystem from 'expo-file-system/legacy';
import { LAN_PORT } from '../lib/pairing';
import { handleLanRequest } from './lan-handler';
import { jsonResponse, parseRequest } from './lan-http';
import { phoneFetch, uploadsDir } from './phone';

type TcpSockets = typeof import('react-native-tcp-socket').default;
type TcpServer = InstanceType<TcpSockets['Server']>;
type TcpSocket = InstanceType<TcpSockets['Socket']>;

export interface LanHostState {
  running: boolean;
  /** Why it could not start (the port is taken, ...). */
  error: string | null;
  /** Requests answered since it started. */
  served: number;
  /** When another device last asked something. */
  lastRequestAt: number | null;
}

let state: LanHostState = { running: false, error: null, served: 0, lastRequestAt: null };
const listeners = new Set<() => void>();
function setState(patch: Partial<LanHostState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const getLanHostState = (): LanHostState => state;
export function subscribeLanHost(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A connection that sends nothing for this long is closed. */
const IDLE_MS = 30_000;

let server: TcpServer | null = null;
let currentCode = '';

/** Starts answering other devices (or changes the pairing code of a running main device). */
export function startLanHost(code: string): void {
  currentCode = code;
  if (server) return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: phone-only native code, kept out of tests and the web
  const mod = require('react-native-tcp-socket') as { default?: TcpSockets } & TcpSockets;
  const s = (mod.default ?? mod).createServer((socket: TcpSocket) => serve(socket));
  s.on('error', (e: Error) => {
    setState({ running: false, error: e?.message ?? String(e) });
    if (server === s) server = null;
    try {
      s.close();
    } catch {
      // already closed
    }
  });
  s.on('close', () => {
    if (server === s) server = null;
    setState({ running: false });
  });
  server = s;
  s.listen({ port: LAN_PORT, host: '0.0.0.0', reuseAddress: true }, () => setState({ running: true, error: null }));
}

export function stopLanHost(): void {
  const s = server;
  server = null;
  if (s) {
    try {
      s.close();
    } catch {
      // not open
    }
  }
  setState({ running: false });
}

function serve(socket: TcpSocket): void {
  let buf = Buffer.alloc(0);
  let answered = false;
  socket.setTimeout(IDLE_MS, () => socket.destroy());
  socket.on('error', () => socket.destroy());
  socket.on('data', (data: string | Uint8Array) => {
    if (answered) return;
    buf = Buffer.concat([buf, typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)]);
    const parsed = parseRequest(buf);
    if (parsed.kind === 'more') return;
    answered = true;
    if (parsed.kind === 'bad') {
      socket.end(jsonResponse(parsed.status, { success: false, error: parsed.reason }));
      return;
    }
    setState({ served: state.served + 1, lastRequestAt: Date.now() });
    handleLanRequest(parsed.request, {
      code: currentCode,
      uploadsDir: uploadsDir(),
      fetch: (path, init) => phoneFetch(path, init),
      readPicture: async (name) => {
        const uri = `${uploadsDir()}${name}`;
        if (!(await FileSystem.getInfoAsync(uri)).exists) return null;
        return Buffer.from(await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }), 'base64');
      },
    }).then(
      (out) => socket.end(out),
      (e) => socket.end(jsonResponse(500, { success: false, error: e instanceof Error ? e.message : String(e) })),
    );
  });
}
