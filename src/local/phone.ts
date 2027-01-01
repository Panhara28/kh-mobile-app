/**
 * kh-pos on this phone: opens the phone's own kh-pos database (the same schema as the kh-pos-v2 server, created on
 * first start) and answers the app's `/api/...` calls with the kh-pos-v2 code in core/. No server is needed.
 */
import { asRollbackJournal } from './backup-file';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as SQLite from 'expo-sqlite';
import { seedDemoRestaurant } from './demo-seed';
import type { SqlDriver } from './driver';
import { emptyDatabase, isBlank } from './erase';
import { migrate } from './migrate';
import { importMenu, runMenuImport } from './menu-import/run';
import { dispatch, localFetch, setPhoneRoute, type LocalResponse } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../core/db/db';
import { kitchenQueueStatus, kitchenWorkerStarted, processKitchenQueue, retryKitchenQueueNow, startKitchenPrintWorker } from '../../core/lib/printing/kitchen-queue';
import { hasTcp } from './printing/tcp';
import { Buffer } from 'buffer';

// kh-pos's printer code (core/lib/printing/escpos.ts) builds the printer's bytes with Node's Buffer
(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;

// uuid / nanoid / bcryptjs take their randomness from the Web Crypto API, which Hermes does not have.
const g = globalThis as { crypto?: { getRandomValues?: unknown; randomUUID?: unknown } };
g.crypto ??= {};
g.crypto.getRandomValues ??= Crypto.getRandomValues;
g.crypto.randomUUID ??= Crypto.randomUUID;

export const PHONE_DB_NAME = 'khpos-local.db';
let db: SQLite.SQLiteDatabase | null = null;
let driver: SqlDriver | null = null;

function driverOf(d: SQLite.SQLiteDatabase): SqlDriver {
  type Bind = SQLite.SQLiteBindValue[];
  return {
    all: (sql, args) => d.getAllSync<Record<string, unknown>>(sql, args as Bind),
    run: (sql, args) => {
      const r = d.runSync(sql, args as Bind);
      return { changes: r.changes, lastInsertRowId: r.lastInsertRowId };
    },
    exec: (sql) => d.execSync(sql),
  };
}

/** Opens (and on first start creates) the phone's kh-pos database. Safe to call again. */
export function openPhoneDatabase(): void {
  if (db) return;
  const d = SQLite.openDatabaseSync(PHONE_DB_NAME);
  d.execSync('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  const sqlDriver = driverOf(d);
  migrate(sqlDriver, migrations as { name: string; sql: string }[]);
  setDriver(sqlDriver);
  driver = sqlDriver;
  db = d;
  // prints the kitchen tickets kh-pos queues (Send to Kitchen) on the branch's network printers, as the kh-pos
  // server does; started once, it reads whichever database is open. Not in Expo Go (no network printing there):
  // the tickets stay queued and print from the installed app
  if (hasTcp()) startKitchenPrintWorker(async () => createDb(), 1000);
}

/**
 * Deletes the phone's kh-pos database (every store, user, product and sale on this phone) and opens a blank one. The
 * file is deleted when it can be; when it can't (still open somewhere, e.g. the kitchen printer worker), every table
 * is dropped inside it and made again, so the data is gone either way. Throws if anything is left.
 */
export async function erasePhoneDatabase(): Promise<void> {
  setDriver(null);
  try {
    db?.closeSync();
  } catch {
    // still in use: emptied below instead
  }
  db = null;
  driver = null;
  await SQLite.deleteDatabaseAsync(PHONE_DB_NAME).catch(() => undefined);
  await FileSystem.deleteAsync(uploadsDir(), { idempotent: true }).catch(() => undefined);
  openPhoneDatabase();
  if (!isBlank(driver!)) {
    emptyDatabase(driver!);
    migrate(driver!, migrations as { name: string; sql: string }[]);
  }
  if (!isBlank(driver!)) throw new Error('The data on this phone could not be cleared. Close the app fully and try again.');
}


/** Where pictures are kept: `file://…/khpos-uploads/` (the main device serves them to others, lan-host.ts). */
export const uploadsDir = () => `${FileSystem.documentDirectory}khpos-uploads/`;

/**
 * A copy of this device's kh-pos database (every store, user, product and sale; not the pictures) as a file in the
 * cache folder, for the share sheet. Returns its file:// address.
 */
export async function exportPhoneBackup(folder = FileSystem.cacheDirectory ?? ''): Promise<string> {
  openPhoneDatabase();
  db!.execSync('PRAGMA wal_checkpoint(FULL);');
  const bytes = asRollbackJournal(await db!.serializeAsync());
  // the shop's own clock: people read the file name (20270101-171107), not the UTC time
  const d = new Date();
  const p2 = (v: number) => String(v).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true }).catch(() => undefined);
  const uri = `${folder}kh-pos-backup-${stamp}.db`;
  await FileSystem.writeAsStringAsync(uri, Buffer.from(bytes).toString('base64'), { encoding: FileSystem.EncodingType.Base64 });
  return uri;
}

/** Thrown when a picked file is not a KH POS backup. */
export class NotABackupError extends Error {}

/**
 * Replaces this device's kh-pos database with a backup file (from exportPhoneBackup). The file is checked first: if it
 * is not a KH POS database nothing changes. A backup from an older app is brought up to date.
 */
export async function restorePhoneBackup(fileUri: string): Promise<void> {
  const b64 = await FileSystem.readAsStringAsync(fileUri, { encoding: FileSystem.EncodingType.Base64 });
  let copy: SQLite.SQLiteDatabase;
  try {
    copy = await SQLite.deserializeDatabaseAsync(asRollbackJournal(new Uint8Array(Buffer.from(b64, 'base64'))));
  } catch {
    throw new NotABackupError('Not a database');
  }
  try {
    const tables = copy.getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('user', 'warehouse', 'setting')");
    if (tables.length !== 3) throw new NotABackupError('Not a KH POS database');
    openPhoneDatabase();
    await SQLite.backupDatabaseAsync({ sourceDatabase: copy, destDatabase: db! });
  } finally {
    await copy.closeAsync().catch(() => undefined);
  }
  migrate(driver!, migrations as { name: string; sql: string }[]);
}

// Pictures (products, categories, logo): kept on the phone; the server put them in cloud storage.
setPhoneRoute('POST', '/api/upload', async (body) => {
  const { fileName, fileContent } = (body ?? {}) as { fileName?: string; fileContent?: string };
  if (!fileName || !fileContent) return { status: 400, json: { error: 'fileName and fileContent are required' } };
  const safe = String(fileName).split(/[\\/]/).pop()!.replace(/[^\w.-]/g, '_');
  await FileSystem.makeDirectoryAsync(uploadsDir(), { intermediates: true }).catch(() => undefined);
  const uri = `${uploadsDir()}${safe}`;
  await FileSystem.writeAsStringAsync(uri, fileContent, { encoding: FileSystem.EncodingType.Base64 });
  return { status: 200, json: { url: uri } };
});

/**
 * Why kitchen tickets have not printed: how many wait, whether this app can print at all (not in Expo Go), and each
 * printer's last error. POST prints what waits now, without the waits after failures.
 */
async function kitchenPrintStatus(headers: Record<string, string>, retry: boolean): Promise<{ status: number; json: unknown }> {
  openPhoneDatabase();
  const authorization = headers.Authorization ?? headers.authorization ?? '';
  const me = await dispatch('/api/user/me', { method: 'GET', headers: { authorization } });
  const user = ((await me.json().catch(() => null)) as { user?: { currentWarehouseId?: string } } | null)?.user;
  if (me.status !== 200 || !user) return { status: 401, json: { success: false, error: 'Sign in again' } };
  let error: string | null = null;
  if (retry && hasTcp()) {
    retryKitchenQueueNow();
    await processKitchenQueue(createDb()).catch((e: unknown) => {
      error = e instanceof Error ? e.message : String(e);
    });
  }
  const waiting = Number(driver!.all('SELECT COUNT(*) AS n FROM print_queue WHERE warehouse_id = ?', [user.currentWarehouseId ?? ''])[0]?.n ?? 0);
  const { printersDown, ticketsFailed } = kitchenQueueStatus();
  return { status: 200, json: { success: true, result: { canPrint: hasTcp() && kitchenWorkerStarted(), waiting, printersDown, ticketsFailed: ticketsFailed.slice(0, 5), error } } };
}
setPhoneRoute('GET', '/api/local/print-status', (_body, headers) => kitchenPrintStatus(headers, false));
setPhoneRoute('POST', '/api/local/print-status', (_body, headers) => kitchenPrintStatus(headers, true));

/** Backups made before a change to many records (the menu import), kept on the device. */
export const keptBackupsDir = () => `${FileSystem.documentDirectory}khpos-backups/`;

// The restaurant menu import (local/menu-import): the plan, or a backup then the import in one transaction. Owner only.
// It runs in its turn of the queue, so no other request can see it half done.
setPhoneRoute('POST', '/api/local/menu-import', async (body, headers) => {
  openPhoneDatabase();
  const authorization = headers.Authorization ?? headers.authorization ?? '';
  const me = await dispatch('/api/user/me', { method: 'GET', headers: { authorization } });
  const user = ((await me.json().catch(() => null)) as { user?: { role?: { role?: string }; currentWarehouseId?: string } } | null)?.user;
  if (me.status !== 200 || user?.role?.role !== 'OWNER') return { status: 403, json: { success: false, error: 'Only the owner can import the menu' } };
  const input = (body ?? {}) as { dryRun?: boolean };
  const deps = {
    sql: driver!,
    dispatch: (path: string, init: { method: string; headers: Record<string, string>; body: string }) => dispatch(path, init),
    tx: <T,>(fn: () => Promise<T>) => createDb().tx(() => fn()) as Promise<T>,
    newId: () => Crypto.randomUUID(),
    now: () => new Date(Date.now() + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19),
  };
  const opts = { authorization, warehouseId: user.currentWarehouseId ?? null };
  if (input.dryRun !== false) return { status: 200, json: { success: true, result: { ...(await runMenuImport(deps, { ...opts, dryRun: true })), backup: null } } };
  // a backup, then the missing categories and the dishes together
  const backup = await exportPhoneBackup(keptBackupsDir());
  const result = await importMenu(deps, opts);
  return { status: 200, json: { success: true, result: { ...result, backup } } };
});

/** Fills this phone's (blank) kh-pos with the demo small restaurant of the web (src/local/demo-seed.ts). */
export async function loadDemoRestaurant(tags: boolean, onProgress: (done: number, what: string) => void): Promise<void> {
  openPhoneDatabase();
  await seedDemoRestaurant({ fetch: localFetch as never, sql: driver!, newId: () => Crypto.randomUUID(), onProgress, tags });
}

/** `fetch` for the API client: the phone's own kh-pos. */
export function phoneFetch(input: string, init?: { method?: string; headers?: Record<string, string>; body?: string | null }): Promise<LocalResponse> {
  openPhoneDatabase();
  return localFetch(input, init);
}
