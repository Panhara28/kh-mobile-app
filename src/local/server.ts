/**
 * kh-pos on the phone: the kh-pos-v2 API route handlers (core/, copied by scripts/sync-core.mjs) answering the app's
 * `/api/...` calls from the phone's own database, with no server. `localFetch` has the shape of `fetch`, so the API
 * client (lib/api.ts) works unchanged.
 *
 * Requests run one at a time: the database has one connection, and a transaction must not see another request's
 * writes half-done. A phone serves one person, so this costs nothing noticeable.
 */
// @ts-ignore generated, not type-checked
import { ROUTES, loadRoute } from '../../core/routes';
// @ts-ignore generated, not type-checked
import { NextRequest } from '../../core/next-compat/server';
// @ts-ignore generated, not type-checked
import { setCurrentRequest } from '../../core/next-compat/request-context';

import { PHONE_ORIGIN } from '../lib/config';

export const LOCAL_ORIGIN = PHONE_ORIGIN;

interface Compiled {
  method: string;
  re: RegExp;
  keys: string[];
  file: string;
  exp: string;
}

let compiled: Compiled[] | null = null;
function routes(): Compiled[] {
  if (compiled) return compiled;
  compiled = (ROUTES as { method: string; path: string; file: string; exp: string }[]).map((r) => {
    const keys: string[] = [];
    const pattern = r.path
      .split('/')
      .map((seg) => {
        if (seg.startsWith(':')) {
          keys.push(seg.slice(1));
          return '([^/]+)';
        }
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    return { method: r.method, re: new RegExp(`^${pattern}/?$`), keys, file: r.file, exp: r.exp };
  });
  return compiled;
}

/** The route for a method and path (first match wins, as on the server), with its `:params`. */
export function matchRoute(method: string, pathname: string): { route: Compiled; params: Record<string, string> } | null {
  for (const route of routes()) {
    if (route.method !== method) continue;
    const m = route.re.exec(pathname);
    if (!m) continue;
    const params: Record<string, string> = {};
    route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1] ?? '')));
    return { route, params };
  }
  return null;
}

export interface LocalResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

function answer(status: number, text: string, headers?: Headers): LocalResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headers ?? new Headers({ 'content-type': 'application/json' }),
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

type PhoneRoute = (body: unknown, headers: Record<string, string>) => Promise<{ status: number; json: unknown }>;
const phoneRoutes = new Map<string, PhoneRoute>();
/** A route the phone answers itself instead of the kh-pos-v2 code (e.g. picture uploads go to the phone's storage). */
export function setPhoneRoute(method: string, path: string, fn: PhoneRoute) {
  phoneRoutes.set(`${method.toUpperCase()} ${path}`, fn);
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Live sync: every change saved here (this device's or a paired device's: they all come through localFetch) moves
 * this counter. GET /api/local/changes answers it at once, without waiting in the queue, and the devices reload what
 * they show when it moves (lib/live-sync.ts). `boot` tells them the main device was restarted (the count starts again).
 */
let changes = 0;
const boot = Math.random().toString(36).slice(2, 10);
export const CHANGES_PATH = '/api/local/changes';
export const changeToken = () => `${boot}:${changes}`;
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** `fetch` for kh-pos on the phone. Only `/api/...` paths exist; the origin is ignored. */
export function localFetch(input: string, init: { method?: string; headers?: Record<string, string>; body?: string | null } = {}): Promise<LocalResponse> {
  const method = (init.method ?? 'GET').toUpperCase();
  if (method === 'GET' && new URL(input, LOCAL_ORIGIN).pathname === CHANGES_PATH) {
    return Promise.resolve(answer(200, JSON.stringify({ success: true, result: changeToken() })));
  }
  const run = queue.then(() => handle(input, init));
  queue = run.catch(() => undefined);
  if (!READS.has(method)) {
    void run.then(
      (r) => {
        if (r.ok) changes++;
      },
      () => undefined,
    );
  }
  return run;
}

/**
 * One kh-pos call without waiting in the queue: only for a phone route, which already runs in its turn and would wait
 * for itself (local/menu-import runs every product through kh-pos inside one transaction this way).
 */
export function dispatch(input: string, init: { method?: string; headers?: Record<string, string>; body?: string | null } = {}): Promise<LocalResponse> {
  return handle(input, init);
}

async function handle(input: string, init: { method?: string; headers?: Record<string, string>; body?: string | null }): Promise<LocalResponse> {
  const method = (init.method ?? 'GET').toUpperCase();
  const url = new URL(input, LOCAL_ORIGIN);
  const own = phoneRoutes.get(`${method} ${url.pathname}`);
  if (own) {
    try {
      const r = await own(init.body ? JSON.parse(init.body) : undefined, init.headers ?? {});
      return answer(r.status, JSON.stringify(r.json));
    } catch (e) {
      return answer(500, JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) }));
    }
  }
  const hit = matchRoute(method, url.pathname);
  if (!hit) return answer(404, JSON.stringify({ success: false, error: `Not found: ${method} ${url.pathname}` }));

  const mod = loadRoute(hit.route.file);
  const handler = mod?.[hit.route.exp];
  if (typeof handler !== 'function') return answer(405, JSON.stringify({ success: false, error: 'Method not allowed' }));

  // kh-pos reads a JSON body whenever Content-Type says JSON; with no body that throws, so drop the header then.
  const headers = { ...(init.headers ?? {}) };
  if (!init.body?.trim()) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'content-type') delete headers[k];
  const req = new NextRequest(`${LOCAL_ORIGIN}${url.pathname}${url.search}`, {
    method,
    headers,
    body: init.body ?? undefined,
    routeParams: hit.params,
  });
  setCurrentRequest(req);
  try {
    const res = await handler(req, { params: Promise.resolve(hit.params) });
    return answer(res.status, await res.text(), res.headers);
  } catch (e) {
    return answer(500, JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) }));
  } finally {
    setCurrentRequest(null);
  }
}
