/**
 * The main device (local/lan-host.ts) as another device sees it: the app's own API client sends real HTTP bytes, they
 * are parsed and answered by kh-pos on a blank database (the same code the main device runs), and the answer's bytes
 * are read back. Only the socket is left out.
 */
import { Buffer } from 'buffer';
import { KhPosApi } from '../lib/api';
import { buildResponse, parseRequest, pictureName, picturesIn, picturesOut } from './lan-http';
import { handleLanRequest, PAIR_HEADER, type LanDeps } from './lan-handler';
import { migrate } from './migrate';
import { nodeDriver } from './journey';
import { localFetch } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { setDriver } from '../../core/db/db';

declare const require: (m: string) => { DatabaseSync: new (path: string) => never };

const CODE = 'ABCD2345';
const UPLOADS = 'file:///data/user/0/com.panahra28.khpos/files/khpos-uploads/';
const pictures = new Map<string, Buffer>([['cake.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])]]);

const deps: LanDeps = {
  code: CODE,
  uploadsDir: UPLOADS,
  fetch: (path, init) => localFetch(path, init),
  readPicture: async (name) => pictures.get(name) ?? null,
};

/** One request over the "wire": bytes out, optionally split in two packets, bytes back. */
async function wire(raw: Buffer, split?: number): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  let parsed = parseRequest(split ? raw.slice(0, split) : raw);
  if (split) {
    expect(parsed.kind).toBe('more');
    parsed = parseRequest(raw);
  }
  if (parsed.kind !== 'done') throw new Error(`not parsed: ${JSON.stringify(parsed)}`);
  const out = await handleLanRequest(parsed.request, deps);
  const headEnd = out.indexOf('\r\n\r\n');
  const [statusLine = '', ...lines] = out.slice(0, headEnd).toString('latin1').split('\r\n');
  const headers: Record<string, string> = {};
  for (const l of lines) headers[l.slice(0, l.indexOf(':')).toLowerCase()] = l.slice(l.indexOf(':') + 1).trim();
  const body = out.slice(headEnd + 4);
  expect(body.length).toBe(Number(headers['content-length']));
  return { status: Number(statusLine.split(' ')[1]), headers, body };
}

function rawRequest(method: string, target: string, headers: Record<string, string>, body?: string): Buffer {
  const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(body, 'utf8');
  const head = [`${method} ${target} HTTP/1.1`, 'Host: 192.168.1.20:8787', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  if (body !== undefined) head.push(`Content-Length: ${bytes.length}`);
  return Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'latin1'), bytes]);
}

/** `fetch` for a second device, going through the main device's HTTP handling. */
function deviceFetch(code: string): typeof fetch {
  return (async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const target = url.replace(/^https?:\/\/[^/]+/, '');
    const r = await wire(rawRequest(init.method ?? 'GET', target, { ...(init.headers ?? {}), [PAIR_HEADER]: code }, init.body));
    const text = r.body.toString('utf8');
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(text), text: async () => text };
  }) as unknown as typeof fetch;
}

jest.setTimeout(120_000);
beforeAll(() => {
  const { DatabaseSync } = require('node:sqlite');
  const db = nodeDriver(new DatabaseSync(':memory:'));
  migrate(db, migrations as { name: string; sql: string }[]);
  setDriver(db);
});

describe('HTTP parsing', () => {
  it('waits for the rest of a request split across packets, then reads the body by its byte length', async () => {
    const body = JSON.stringify({ name: 'បាយឆា' }); // Khmer: more bytes than characters
    const raw = rawRequest('POST', '/api/x', { 'Content-Type': 'application/json' }, body);
    expect(parseRequest(raw.slice(0, raw.length - 3)).kind).toBe('more');
    const done = parseRequest(raw);
    expect(done.kind === 'done' && done.request.body.toString('utf8')).toBe(body);
  });

  it('reads a chunked body', () => {
    const raw = Buffer.from('POST /api/x HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n', 'latin1');
    const done = parseRequest(raw);
    expect(done.kind === 'done' && done.request.body.toString()).toBe('Wikipedia');
    expect(parseRequest(raw.slice(0, raw.length - 2)).kind).toBe('more');
  });

  it('refuses garbage and oversized bodies', () => {
    expect(parseRequest(Buffer.from('hello\r\n\r\n'))).toMatchObject({ kind: 'bad', status: 400 });
    expect(parseRequest(Buffer.from('POST / HTTP/1.1\r\nContent-Length: 999999999\r\n\r\n'))).toMatchObject({ kind: 'bad', status: 413 });
  });

  it('writes the byte length of the body', () => {
    const out = buildResponse(200, 'text/plain', 'ខ្មែរ');
    expect(out.toString('latin1')).toContain(`Content-Length: ${Buffer.byteLength('ខ្មែរ')}`);
  });
});

describe('pictures', () => {
  it('turns the main device file paths into addresses others can load, and back', () => {
    const stored = `{"url":"${UPLOADS}cake.png"}`;
    const shown = picturesOut(stored, UPLOADS, 'http://192.168.1.20:8787');
    expect(shown).toBe('{"url":"http://192.168.1.20:8787/khpos-uploads/cake.png"}');
    // the address may have changed since: the database keeps the path, not the address
    expect(picturesIn(shown.replace('192.168.1.20', '192.168.1.33'), UPLOADS)).toBe(stored);
  });

  it('serves a picture without pairing, but no path tricks', async () => {
    const r = await wire(rawRequest('GET', '/khpos-uploads/cake.png', {}));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect([...r.body]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(pictureName('/khpos-uploads/..%2Fsecret.db')).toBeNull();
    expect((await wire(rawRequest('GET', '/khpos-uploads/none.png', {}))).status).toBe(404);
  });
});

describe('another device using the main device', () => {
  let token: string | null = null;
  const device = new KhPosApi('http://192.168.1.20:8787', () => token, deviceFetch(CODE));

  it('refuses a device without the pairing code', async () => {
    const stranger = new KhPosApi('http://192.168.1.20:8787', () => null, deviceFetch('WRONG234'));
    await expect(stranger.call('GET', '/api/user/has-user')).rejects.toMatchObject({ kind: 'forbidden' });
    expect((await wire(rawRequest('GET', '/api/user/has-user', {}))).status).toBe(403);
  });

  it('answers health checks without pairing (the app checks it can reach the main device)', async () => {
    expect((await wire(rawRequest('GET', '/health', {}))).status).toBe(200);
  });

  it('runs kh-pos for a paired device: register on the main device, then sign in from the other one', async () => {
    expect(await device.call('GET', '/api/user/has-user')).toMatchObject({ result: false });
    await device.call('POST', '/api/user/first-user', { ownerName: 'Owner', warehouseName: 'Shop', address: 'PP', phoneNumber: '012345678', userName: 'owner', password: '123123' });
    expect(await device.call('GET', '/api/user/has-user')).toMatchObject({ result: true });
    await expect(device.login('owner', 'nope')).rejects.toMatchObject({ kind: 'invalidCredentials' });
    token = await device.login('owner', '123123');
    expect((await device.me()).username).toBe('owner');
  });

  it('a request split across packets gets the same answer', async () => {
    const raw = rawRequest('GET', '/api/user/me', { Authorization: `Bearer ${token}`, [PAIR_HEADER]: CODE });
    const r = await wire(raw, 20);
    expect(r.status).toBe(200);
    expect(r.body.toString('utf8')).toContain('"username":"owner"');
  });
});
