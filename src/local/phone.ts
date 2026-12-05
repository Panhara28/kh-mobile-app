/**
 * kh-pos on this phone: opens the phone's own kh-pos database (the same schema as the kh-pos-v2 server, created on
 * first start) and answers the app's `/api/...` calls with the kh-pos-v2 code in core/. No server is needed.
 */
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as SQLite from 'expo-sqlite';
import { seedDemoRestaurant } from './demo-seed';
import type { SqlDriver } from './driver';
import { migrate } from './migrate';
import { localFetch, setPhoneRoute, type LocalResponse } from './server';
// @ts-ignore generated
import migrations from '../../core/migrations.json';
// @ts-ignore generated
import { createDb, setDriver } from '../../core/db/db';
import { startKitchenPrintWorker } from '../../core/lib/printing/kitchen-queue';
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
  if (hasTcp()) startKitchenPrintWorker(async () => createDb());
}

/** Deletes the phone's kh-pos database (every store, user, product and sale on this phone). Opens a blank one. */
export async function erasePhoneDatabase(): Promise<void> {
  setDriver(null);
  db?.closeSync();
  db = null;
  driver = null;
  await SQLite.deleteDatabaseAsync(PHONE_DB_NAME).catch(() => undefined);
  await FileSystem.deleteAsync(uploadsDir(), { idempotent: true }).catch(() => undefined);
  openPhoneDatabase();
}

const uploadsDir = () => `${FileSystem.documentDirectory}khpos-uploads/`;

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
