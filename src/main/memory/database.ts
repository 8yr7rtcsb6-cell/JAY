import { chmodSync, existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/** A reason the user should read. */
export class LibraryError extends Error {
  override readonly name = 'LibraryError'
}
/** The file isn't a sound database any more. Nothing else counts as damage, such as a full disk. */
export class DamagedError extends Error {
  override readonly name = 'DamagedError'
}

/** Marks the file as JAY's own, so another program's database is never taken for a backup. */
const APPLICATION_ID = 0x4a41_5931

/** Each step moves the database one version up. Never change one that was released: add another. */
const STEPS = [
  `
  CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, place INTEGER NOT NULL) STRICT;
  CREATE TABLE items (
    n INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    at INTEGER NOT NULL,
    data TEXT NOT NULL,
    refs TEXT NOT NULL DEFAULT '',
    folder TEXT REFERENCES folders (id) ON DELETE SET NULL,
    deleted INTEGER,
    picture BLOB,
    pictured INTEGER,
    UNIQUE (kind, id)
  ) STRICT;
  CREATE TABLE versions (
    n INTEGER PRIMARY KEY AUTOINCREMENT,
    item INTEGER NOT NULL REFERENCES items (n) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kept INTEGER NOT NULL,
    label TEXT,
    count INTEGER NOT NULL,
    print TEXT NOT NULL,
    data BLOB NOT NULL,
    refs TEXT NOT NULL DEFAULT '',
    picture BLOB
  ) STRICT;
  CREATE INDEX versions_item ON versions (item, n);
  CREATE TABLE marks (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE VIRTUAL TABLE search USING fts5 (title, body, tokenize = 'unicode61 remove_diacritics 2');
  INSERT INTO search (search, rank) VALUES ('secure-delete', 1);
  `,
  `
  CREATE TABLE synced (kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, print TEXT NOT NULL, PRIMARY KEY (kind, id)) STRICT;
  `
]

const CORRUPT = 11
const NOT_A_DATABASE = 26
/** SQLite's own number for what went wrong. The lower byte is the kind. */
const codeOf = (error: unknown): number =>
  error instanceof Error && 'errcode' in error && typeof error.errcode === 'number' ? error.errcode & 0xff : 0

/** Turns SQLite's word for a broken file into JAY's. Everything else goes on as it is. */
export function telling<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    if ([CORRUPT, NOT_A_DATABASE].includes(codeOf(error))) throw new DamagedError('The database is damaged', { cause: error })
    throw error
  }
}

const numberOf = (db: DatabaseSync, pragma: string): number => Number(Object.values(db.prepare(`PRAGMA ${pragma}`).get() ?? {})[0])

/** All or nothing. */
export function together<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

interface Options {
  /** A finished file, such as a backup, stays one file without a journal next to it. */
  single?: boolean
  readOnly?: boolean
}

export function openDatabase(file: string, { single = false, readOnly = false }: Options = {}): DatabaseSync {
  const fresh = !existsSync(file)
  const db = new DatabaseSync(file, { readOnly, timeout: 2000 })
  try {
    return telling(() => {
      // Only this user of the computer may read it.
      if (fresh) chmodSync(file, 0o600)
      const version = numberOf(db, 'user_version')
      if (version === 0 && (single || readOnly)) throw new LibraryError('This file isn’t from JAY.')
      if (!fresh && version > 0 && numberOf(db, 'application_id') !== APPLICATION_ID) throw new LibraryError('This file isn’t from JAY.')
      if (version > STEPS.length) throw new LibraryError('This was saved by a newer version of JAY. Update JAY to open it.')
      // Finds torn pages and broken structure. Takes milliseconds for a normal library.
      const check = db.prepare('PRAGMA quick_check(1)').get()
      if (Object.values(check ?? {})[0] !== 'ok') throw new DamagedError('The database failed its check')
      if (readOnly) return db
      // A save counts only once it is on the disk, so a power cut can't take it back.
      db.exec(`PRAGMA journal_mode = ${single ? 'DELETE' : 'WAL'}; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;`)
      for (const [index, step] of STEPS.entries()) {
        if (index < version) continue
        together(db, () => db.exec(`${step}; PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${index + 1};`))
      }
      return db
    })
  } catch (error) {
    db.close()
    throw error
  }
}
