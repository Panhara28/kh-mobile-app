/** A backup copied from the phone's WAL database can be opened again (restore read it in memory and failed, code 14). */
import { asRollbackJournal } from './backup-file';

declare const require: (m: string) => any;

it('marks a WAL database copy as a classic-journal file, keeping every row', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'khpos-backup-'));
  const src = path.join(dir, 'shop.db');
  const db = new DatabaseSync(src);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE product (title TEXT); INSERT INTO product VALUES ('Fried rice'), ('Coca-Cola');");
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  db.close();

  const bytes = new Uint8Array(fs.readFileSync(src));
  expect([bytes[18], bytes[19]]).toEqual([2, 2]);
  const fixed = asRollbackJournal(bytes);
  expect([fixed[18], fixed[19]]).toEqual([1, 1]);

  const copy = path.join(dir, 'copy.db');
  fs.writeFileSync(copy, fixed);
  const back = new DatabaseSync(copy, { readOnly: true });
  expect(back.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'delete' });
  expect(back.prepare('SELECT COUNT(*) AS n FROM product').get()).toEqual({ n: 2 });
  back.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('leaves other files alone', () => {
  const junk = new Uint8Array(200).fill(2);
  expect(asRollbackJournal(junk)[18]).toBe(2);
});
