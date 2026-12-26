import { chmodSync, existsSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { SealError, type Seal } from '../security/seal'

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
  `,
  // From here on every text in the file is sealed, and the search index only lives in memory.
  'DROP TABLE search;'
]
export const SEALED = 3

/** What a full backup has on top. */
export const EXTRA_TABLES = [
  'CREATE TABLE key (data TEXT NOT NULL) STRICT',
  'CREATE TABLE files (owner TEXT NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (owner, name)) STRICT',
  'CREATE TABLE models (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT'
]

/**
 * A database can carry triggers and views, which would run inside the library once it is opened.
 * JAY has none, so a file from outside may contain exactly what its version of JAY makes.
 */
function checkShape(db: DatabaseSync, version: number): void {
  const model = new DatabaseSync(':memory:')
  try {
    for (const step of STEPS.slice(0, version)) model.exec(step)
    const objects = (of: DatabaseSync): string[] => of.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE sql IS NOT NULL').all().map((row) => JSON.stringify([row['type'], row['name'], row['tbl_name'], row['sql']]))
    const known = new Set(objects(model))
    for (const sql of EXTRA_TABLES) {
      const name = sql.split(' ')[2]
      known.add(JSON.stringify(['table', name, name, sql]))
    }
    if (objects(db).some((object) => !known.has(object))) throw new DamagedError('The file has parts that JAY didn’t make')
  } finally {
    model.close()
  }
}

/** Read from the file's first bytes, without opening it. Zero when it isn't a database. */
export async function versionOf(file: string): Promise<number> {
  const handle = await open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(100), 0, 100, 0)
    return bytesRead === 100 && buffer.toString('latin1', 0, 15) === 'SQLite format 3' ? buffer.readUInt32BE(60) : 0
  } finally {
    await handle.close()
  }
}

/** What the cloud copy calls something that is deleted on both sides. */
export const GONE = 'gone'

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

/** Everything readable in the database goes through these, with a name for the place it is in. */
interface Change {
  text: (text: string, place: string) => string
  bytes: (bytes: Uint8Array, place: string) => Uint8Array
  print: (print: string) => string
}

/** A mark that opens only with the key the whole file was sealed with. */
const PROOF = 'proof'

/** Where a sealed value belongs. It opens nowhere else. */
export const PLACES = {
  title: (kind: string, id: string) => `${kind}/${id}/title`,
  data: (kind: string, id: string) => `${kind}/${id}/data`,
  picture: (kind: string, id: string) => `${kind}/${id}/picture`,
  version: (kind: string, id: string) => `${kind}/${id}/version`,
  label: (kind: string, id: string) => `${kind}/${id}/label`,
  folder: (id: string) => `folder/${id}`,
  mark: (name: string) => `mark/${name}`
}
/** What the window had open, with unsent text. The other marks are numbers and switches. */
export const SEALED_MARKS: readonly string[] = ['session', PROOF]

const numbers = (db: DatabaseSync, table: 'items' | 'versions'): { n: number }[] => db.prepare(`SELECT n FROM ${table}`).all() as unknown as { n: number }[]

/** Rewrites every value. One row at a time, because all of them together may not fit into memory. */
function changeAll(db: DatabaseSync, { text, bytes, print }: Change): void {
  const readItem = db.prepare('SELECT kind, id, title, data, picture FROM items WHERE n = ?')
  const writeItem = db.prepare('UPDATE items SET title = ?, data = ?, picture = ? WHERE n = ?')
  for (const { n } of numbers(db, 'items')) {
    const { kind, id, title, data, picture } = readItem.get(n) as unknown as { kind: string; id: string; title: string; data: string; picture: Uint8Array | null }
    writeItem.run(text(title, PLACES.title(kind, id)), text(data, PLACES.data(kind, id)), picture && bytes(picture, PLACES.picture(kind, id)), n)
  }
  const readVersion = db.prepare('SELECT kind, id, label, versions.data, print, versions.picture FROM versions JOIN items ON items.n = versions.item WHERE versions.n = ?')
  const writeVersion = db.prepare('UPDATE versions SET label = ?, data = ?, print = ?, picture = ? WHERE n = ?')
  for (const { n } of numbers(db, 'versions')) {
    const row = readVersion.get(n) as unknown as { kind: string; id: string; label: string | null; data: Uint8Array; print: string; picture: Uint8Array | null }
    const { kind, id, label, data, picture } = row
    writeVersion.run(label === null ? null : text(label, PLACES.label(kind, id)), bytes(data, PLACES.version(kind, id)), print(row.print), picture && bytes(picture, PLACES.picture(kind, id)), n)
  }
  for (const { id, name } of db.prepare('SELECT id, name FROM folders').all()) {
    db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(text(String(name), PLACES.folder(String(id))), id as string)
  }
  for (const { name, value } of db.prepare('SELECT name, value FROM marks').all()) {
    if (SEALED_MARKS.includes(String(name))) db.prepare('UPDATE marks SET value = ? WHERE name = ?').run(text(String(value), PLACES.mark(String(name))), name as string)
  }
}

/** Whether this file was sealed with this key. */
export function belongsTo(db: DatabaseSync, seal: Seal): boolean {
  const value = db.prepare('SELECT value FROM marks WHERE name = ?').get(PROOF)?.['value']
  try {
    return typeof value === 'string' && seal.openText(value, PLACES.mark(PROOF)) === PROOF
  } catch (error) {
    if (error instanceof SealError) return false
    throw error
  }
}

/** For a backup from another account. What the versions and the cloud were compared by is worth nothing here. */
export function resealDatabase(db: DatabaseSync, from: Seal, to: Seal): void {
  together(db, () => {
    changeAll(db, {
      text: (value, place) => to.closeText(from.openText(value, place), place),
      bytes: (value, place) => to.close(from.open(value, place), place),
      print: () => ''
    })
    db.exec('DELETE FROM synced')
  })
}

export function openDatabase(file: string, seal: Seal, { single = false, readOnly = false }: Options = {}): DatabaseSync {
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
      if (single) checkShape(db, version)
      if (readOnly) return db
      // A save counts only once it is on the disk, so a power cut can't take it back.
      db.exec(`PRAGMA journal_mode = ${single ? 'DELETE' : 'WAL'}; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;`)
      for (const [index, step] of STEPS.entries()) {
        if (index < version) continue
        together(db, () => {
          db.exec(step)
          if (index + 1 === SEALED) {
            changeAll(db, { text: seal.closeText, bytes: seal.close, print: seal.print })
            db.prepare('INSERT INTO marks VALUES (?, ?)').run(PROOF, seal.closeText(PROOF, PLACES.mark(PROOF)))
            for (const { kind, id, print } of db.prepare('SELECT kind, id, print FROM synced').all()) {
              if (print !== GONE) db.prepare('UPDATE synced SET print = ? WHERE kind = ? AND id = ?').run(seal.print(String(print)), String(kind), String(id))
            }
          }
          db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${index + 1};`)
        })
      }
      // Pages the readable text was on are still in the file, and in the journal next to it.
      if (!fresh && version < SEALED) db.exec(`VACUUM; ${single ? '' : 'PRAGMA wal_checkpoint(TRUNCATE);'}`)
      return db
    })
  } catch (error) {
    db.close()
    throw error
  }
}
