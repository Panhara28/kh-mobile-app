/**
 * What the main device answers to the shop's other devices: kh-pos's `/api/...` (the same code the device itself uses,
 * through `localFetch`) for paired devices only, and the pictures kept on the device. Socket code is in lan-host.ts;
 * this part has no React Native, so it is tested in Node.
 */
import { Buffer } from 'buffer';
import { PAIR_HEADER } from '../lib/pairing';
import { buildResponse, jsonResponse, pictureName, picturesIn, picturesOut, pictureType, sameKey, type HttpRequest } from './lan-http';

export { PAIR_HEADER };

/** The answer of `localFetch` (local/server.ts), as much of it as is needed here. */
interface LocalAnswer {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface LanDeps {
  /** The pairing code shown on the main device. */
  code: string;
  /** `file://…/khpos-uploads/`, where the main device keeps pictures. */
  uploadsDir: string;
  /** kh-pos on this device. */
  fetch(path: string, init: { method: string; headers: Record<string, string>; body: string | null }): Promise<LocalAnswer>;
  /** A picture's bytes, or null when there is none of that name. */
  readPicture(name: string): Promise<Buffer | null>;
}

/** Request headers kh-pos reads; the rest (host, the pairing code, connection) stay here. */
const PASSED = new Set(['authorization', 'content-type', 'x-device-id', 'x-device-label', 'accept', 'accept-language']);

export async function handleLanRequest(req: HttpRequest, deps: LanDeps): Promise<Buffer> {
  const path = req.target.split('?')[0] ?? '';

  if (req.method === 'GET' && (path === '/' || path === '/health')) {
    return jsonResponse(200, { success: true, app: 'kh-pos', role: 'main-device' });
  }

  const picture = pictureName(path);
  if (picture) {
    if (req.method !== 'GET') return jsonResponse(405, { success: false, error: 'Method not allowed' });
    const bytes = await deps.readPicture(picture).catch(() => null);
    return bytes ? buildResponse(200, pictureType(picture), bytes) : jsonResponse(404, { success: false, error: 'No such picture' });
  }

  if (!path.startsWith('/api/')) return jsonResponse(404, { success: false, error: 'Not found' });
  if (!sameKey(req.headers[PAIR_HEADER], deps.code)) {
    return jsonResponse(403, { success: false, error: 'This device is not paired with the main device. Scan its QR code again.' });
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) if (PASSED.has(name)) headers[name] = value;
  const body = req.body.length > 0 ? picturesIn(req.body.toString('utf8'), deps.uploadsDir) : null;
  try {
    const res = await deps.fetch(req.target, { method: req.method, headers, body });
    const origin = `http://${req.headers.host ?? 'localhost'}`;
    const text = picturesOut(await res.text(), deps.uploadsDir, origin);
    return buildResponse(res.status, res.headers.get('content-type') ?? 'application/json; charset=utf-8', text);
  } catch (e) {
    return jsonResponse(500, { success: false, error: e instanceof Error ? e.message : String(e) });
  }
}
