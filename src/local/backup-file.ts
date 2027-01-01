/**
 * A database file copied from a WAL database says so in its header (bytes 18 and 19 are 2). Opened in memory, as a
 * backup is read, SQLite then looks for a -wal file and fails ("unable to open database file", code 14). Setting both
 * to 1 (the classic journal) changes nothing else: the copy holds every page already. Backups saved before this fix
 * are mended here too.
 */
export function asRollbackJournal(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 100 && bytes[18] === 2 && bytes[19] === 2 && String.fromCharCode(...bytes.subarray(0, 15)) === 'SQLite format 3') {
    bytes[18] = 1;
    bytes[19] = 1;
  }
  return bytes;
}
