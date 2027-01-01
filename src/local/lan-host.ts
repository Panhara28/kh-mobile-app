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

/**
 * The server socket always has this id (the library numbers sockets 0, 1, 2...). An app reload (an update, or Metro in
 * development) starts the JavaScript again but leaves the old socket open, holding the port; with the same id its
 * connections reach the new code, and it can still be closed.
 */
const LAN_SERVER_ID = 87_870;
/**
 * One server object for the app's life, kept on globalThis so a second copy of this file (Fast Refresh in development)
 * reuses it. Its events go through `holder`, which each copy points at its own functions, so the newest code answers.
 */
interface Holder {
  s: TcpServer | null;
  /** The native server with LAN_SERVER_ID exists. Closing one that doesn't crashes the app (an Android exception), so
   * it is closed only then. */
  nativeOpen: boolean;
  serve: (socket: TcpSocket) => void;
  onError: (message: string) => void;
  onClose: () => void;
}
const holder = ((globalThis as { __khposLan?: Holder }).__khposLan ??= { s: null, nativeOpen: false, serve: () => undefined, onError: () => undefined, onClose: () => undefined });

let currentCode = '';
let wanted = false;
let starting = false;
/** The socket from before a reload answers for us (its port could not be opened again). */
let adopted = false;
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const RETRY_MS = 2000;
const MAX_RETRIES = 15;

function lanServer(): TcpServer {
  if (holder.s) return holder.s;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when used: phone-only native code, kept out of tests and the web
  const mod = require('react-native-tcp-socket') as { default?: TcpSockets } & TcpSockets;
  const s = (mod.default ?? mod).createServer((socket: TcpSocket) => holder.serve(socket));
  (s as unknown as { _id: number })._id = LAN_SERVER_ID;
  // the library also closes the server itself on an error: only ask Android when the server is really there
  const raw = s as unknown as { close: (cb?: (err?: Error) => void) => TcpServer; _localAddress?: string; _setDisconnected?: () => void };
  const rawClose = raw.close.bind(s);
  raw.close = (cb) => {
    if (holder.nativeOpen && raw._localAddress) {
      holder.nativeOpen = false;
      return rawClose(cb);
    }
    raw._setDisconnected?.();
    s.listening = false;
    cb?.();
    return s;
  };
  s.on('error', (e: Error) => holder.onError(e?.message ?? String(e)));
  s.on('close', () => holder.onClose());
  holder.s = s;
  return s;
}

function listen(): void {
  starting = true;
  lanServer().listen({ port: LAN_PORT, host: '0.0.0.0', reuseAddress: true }, () => {
    holder.nativeOpen = true;
    starting = false;
    adopted = false;
    retries = 0;
    setState({ running: true, error: null });
  });
}

function onError(message: string): void {
  starting = false;
  if (!wanted) return;
  if (!/EADDRINUSE|in use/i.test(message)) {
    setState({ running: false, error: message });
    return;
  }
  // The port is taken: by our socket from before a reload (it then answers as this main device), or by one closing.
  void answersHere().then((ok) => {
    if (!wanted) return;
    if (ok) {
      // it answered through our id, so Android has a server with it
      holder.nativeOpen = true;
      adopted = true;
      retries = 0;
      setState({ running: true, error: null });
    } else if (retries < MAX_RETRIES) {
      retries++;
      setState({ running: false, error: null });
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (wanted) listen();
      }, RETRY_MS);
    } else setState({ running: false, error: message });
  });
}

/** Starts answering other devices (or changes the pairing code of a running main device). */
export function startLanHost(code: string): void {
  currentCode = code;
  wanted = true;
  if (state.running || starting || retryTimer) return;
  listen();
}

/** Whether this device's port answers as a main device (kh-pos health), within a few seconds. */
async function answersHere(): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3000);
  try {
    const r = await fetch(`http://127.0.0.1:${LAN_PORT}/health`, { signal: ctl.signal });
    const j = (await r.json()) as { role?: string };
    return r.ok && j.role === 'main-device';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function stopLanHost(): void {
  wanted = false;
  retries = 0;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const s = holder.s;
  if (s?.listening) {
    try {
      s.close();
    } catch {
      // not open
    }
  } else if (adopted && holder.nativeOpen) {
    // The socket from before the reload has our id (it answered through it), so Android can close it.
    holder.nativeOpen = false;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- phone-only native code
    const { NativeModules } = require('react-native') as typeof import('react-native');
    try {
      (NativeModules.TcpSockets as { close?: (id: number) => void } | undefined)?.close?.(LAN_SERVER_ID);
    } catch {
      // already closed
    }
  }
  adopted = false;
  setState({ running: false });
}

function serve(socket: TcpSocket): void {
  // Turned off, but the socket from before an app reload can't be closed: answer nothing.
  if (!wanted) {
    socket.destroy();
    return;
  }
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

holder.serve = serve;
holder.onError = onError;
holder.onClose = () => {
  if (!adopted) setState({ running: false });
};
