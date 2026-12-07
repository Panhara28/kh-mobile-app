/**
 * The small piece of HTTP/1.1 the main device needs to answer the shop's other devices (local/lan-host.ts): read one
 * request from the bytes a connection sent, write one answer. No keep-alive: every answer closes the connection.
 * Pure (no React Native), so it is tested in Node.
 */
import { Buffer } from 'buffer';

export interface HttpRequest {
  method: string;
  /** Path and query, e.g. `/api/product-v2?limit=30`. */
  target: string;
  /** Header names in lower case. */
  headers: Record<string, string>;
  body: Buffer;
}

/** A picture upload is sent as base64 in JSON: allow a big one, refuse anything silly. */
export const MAX_BODY = 40 * 1024 * 1024;
const MAX_HEAD = 64 * 1024;
const HEAD_END = Buffer.from('\r\n\r\n');

export type ParseResult = { kind: 'more' } | { kind: 'bad'; status: 400 | 413 | 501; reason: string } | { kind: 'done'; request: HttpRequest };

/** One request from the start of `buf`: `more` until all of it has arrived. */
export function parseRequest(buf: Buffer): ParseResult {
  const headEnd = buf.indexOf(HEAD_END);
  if (headEnd < 0) return buf.length > MAX_HEAD ? { kind: 'bad', status: 413, reason: 'Headers too large' } : { kind: 'more' };

  const lines = buf.slice(0, headEnd).toString('latin1').split('\r\n');
  const start = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/.exec(lines[0] ?? '');
  if (!start) return { kind: 'bad', status: 400, reason: 'Bad request line' };
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon <= 0) return { kind: 'bad', status: 400, reason: 'Bad header' };
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[name] = headers[name] ? `${headers[name]}, ${value}` : value;
  }
  const rest = buf.slice(headEnd + HEAD_END.length);
  const done = (body: Buffer): ParseResult => ({ kind: 'done', request: { method: start[1] ?? 'GET', target: start[2] ?? '/', headers, body } });

  const encoding = (headers['transfer-encoding'] ?? '').toLowerCase();
  if (encoding) {
    if (encoding !== 'chunked') return { kind: 'bad', status: 501, reason: `Transfer-Encoding ${encoding}` };
    return readChunked(rest, done);
  }
  const lengthText = headers['content-length'];
  const length = lengthText === undefined ? 0 : Number(lengthText);
  if (!Number.isInteger(length) || length < 0) return { kind: 'bad', status: 400, reason: 'Bad Content-Length' };
  if (length > MAX_BODY) return { kind: 'bad', status: 413, reason: 'Body too large' };
  if (rest.length < length) return { kind: 'more' };
  return done(rest.slice(0, length));
}

function readChunked(data: Buffer, done: (body: Buffer) => ParseResult): ParseResult {
  const parts: Buffer[] = [];
  let at = 0;
  let total = 0;
  for (;;) {
    const lineEnd = data.indexOf('\r\n', at);
    if (lineEnd < 0) return { kind: 'more' };
    const size = parseInt(data.slice(at, lineEnd).toString('latin1').split(';')[0] ?? '', 16);
    if (!Number.isFinite(size) || size < 0) return { kind: 'bad', status: 400, reason: 'Bad chunk size' };
    total += size;
    if (total > MAX_BODY) return { kind: 'bad', status: 413, reason: 'Body too large' };
    const chunkStart = lineEnd + 2;
    if (size === 0) {
      // the last chunk, then (no trailers) an empty line
      return data.indexOf('\r\n', chunkStart) < 0 ? { kind: 'more' } : done(Buffer.concat(parts));
    }
    if (data.length < chunkStart + size + 2) return { kind: 'more' };
    parts.push(data.slice(chunkStart, chunkStart + size));
    at = chunkStart + size + 2;
  }
}

const REASONS: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  413: 'Payload Too Large',
  500: 'Internal Server Error',
  501: 'Not Implemented',
};

/** The bytes of one answer, closing the connection. */
export function buildResponse(status: number, contentType: string, body: Buffer | string): Buffer {
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  const head =
    `HTTP/1.1 ${status} ${REASONS[status] ?? 'Status'}\r\n` +
    `Content-Type: ${contentType}\r\n` +
    `Content-Length: ${bytes.length}\r\n` +
    'Cache-Control: no-store\r\n' +
    'Connection: close\r\n\r\n';
  return Buffer.concat([Buffer.from(head, 'latin1'), bytes]);
}

export const jsonResponse = (status: number, json: unknown): Buffer => buildResponse(status, 'application/json; charset=utf-8', JSON.stringify(json));

/** The served path of the main device's pictures. */
export const UPLOADS_PATH = '/khpos-uploads/';

/**
 * Pictures are kept on the main device as `file://…/khpos-uploads/<name>`, which no other device can open. In an answer
 * they become `http://<main device>/khpos-uploads/<name>`, served by the main device.
 */
export function picturesOut(text: string, uploadsDir: string, origin: string): string {
  return uploadsDir ? text.split(uploadsDir).join(`${origin}${UPLOADS_PATH}`) : text;
}

/** And back, in what another device sends: the database keeps the main device's own path, whatever its address. */
export function picturesIn(text: string, uploadsDir: string): string {
  return uploadsDir ? text.replace(/https?:\/\/[^\s"'/\\]+\/khpos-uploads\//g, uploadsDir) : text;
}

/** A picture's file name from a served path, or null (no folders, no `..`). */
export function pictureName(path: string): string | null {
  if (!path.startsWith(UPLOADS_PATH)) return null;
  const name = decodeURIComponent(path.slice(UPLOADS_PATH.length));
  return /^[\w.-]+$/.test(name) && !name.startsWith('.') ? name : null;
}

const PICTURE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
export const pictureType = (name: string): string => PICTURE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/** Whether two keys match, taking the same time wherever they differ. */
export function sameKey(a: string | undefined, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
