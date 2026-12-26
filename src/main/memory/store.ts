import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  BIN_DAYS, HISTORY_KINDS, type Backup, type BinEntry, type Folder, type HistoryKind, type ItemRef, type LibraryLoad,
  type LibraryOverview, type Picture, type Recovery, type SearchHit, type SessionMark, type Version
} from '@shared/library'
import type { CollectionName, Library, MemoryEntry } from '@shared/types'
import type { Safe } from '../security/safe'
import { SealError, type Seal } from '../security/seal'
import { COLLECTION_NAMES, PARSERS } from '../services/collections'
import { createBackups, type Backups } from './backups'
import { DamagedError, LibraryError, openDatabase, PLACES, SEALED_MARKS, telling, together } from './database'
import { importOldFiles } from './oldFiles'
import { chooseMemories, recollect, type Recollection, type Work } from './recall'
import { factsOf, pictureUrl, printOf } from './records'
import { createMerge, type Here, type Merge } from '../sync/merge'
import { INDEX, relatedTo, searchLibrary } from './search'
import { isWorthKeeping, surplus } from './versions'

const DAY_MS = 24 * 60 * 60 * 1000

export interface LibraryStore {
  load: () => LibraryLoad
  save: (change: { epoch: number; name: CollectionName; put: unknown[]; remove: string[] }) => Promise<void>
  /** Those that may go to a model, the ones that fit the question first when there are very many. */
  memoriesFor: (question: string) => MemoryEntry[]
  recall: (question: string, conversation?: string) => Recollection | null
  search: (query: string) => SearchHit[]
  setSession: (mark: SessionMark) => void
  setFolders: (folders: Folder[]) => void
  file: (items: ItemRef[], folder: string | null) => void
  setPicture: (item: ItemRef, picture: Uint8Array, at: number) => void
  versions: (item: ItemRef) => Version[]
  /** The work as it was then. */
  version: (number: number) => Library[HistoryKind][number]
  /** Keeps the work as it is now. */
  keepVersion: (item: ItemRef, label: string | null) => Version[]
  removeVersion: (number: number) => void
  /** Takes something out of the bin again. */
  restore: (item: ItemRef) => Library[CollectionName][number]
  /** Deletes for good, here and in every backup. Returns the ids of files nothing needs any more. */
  purge: (items: ItemRef[]) => Promise<string[]>
  /** Purges what has been in the bin long enough. */
  expire: () => Promise<string[]>
  wipe: (kind: CollectionName | 'all') => Promise<string[]>
  overview: () => Promise<LibraryOverview>
  /** Whether anything needs this 3D model or STEP file, also in the bin or in an older version. */
  needs: (file: string) => boolean
  one: (item: ItemRef) => Library[CollectionName][number]
  /** Everything as it is now, without what is in the bin. */
  all: () => Library & { folders: Folder[]; filing: Record<string, string> }
  backUp: (kind: Backup['kind']) => Promise<void>
  /** Makes the automatic backup when one is due, and lets old ones go. */
  tend: () => Promise<void>
  /** Writes a sound copy of the database to a new file. */
  copyTo: (file: string) => Promise<void>
  /** Makes this file the library. What is there now is backed up first. `own` is the key of the account it came from. */
  replaceWith: (file: string, own?: Seal) => Promise<void>
  backups: Backups
  /** For the copy in the cloud. */
  merge: Merge
  filed: () => { folders: Folder[]; filing: Record<string, string> }
  /** Forgets what the cloud has. */
  unsync: () => void
  /** The window stopped working and starts again. */
  interrupted: () => void
  /** Says that JAY was closed properly, and lets go of the file. */
  close: () => void
}

/** A row as it is in the file, where title, content and picture are sealed. */
interface Row {
  n: number
  kind: CollectionName
  id: string
  title: string
  at: number
  data: string
  refs: string
  folder: string | null
  deleted: number | null
  picture: Uint8Array | null
  pictured: number | null
}

const hasHistory = (kind: CollectionName): kind is HistoryKind => (HISTORY_KINDS as readonly string[]).includes(kind)

function parseItem<Name extends CollectionName>(kind: Name, value: unknown): Library[Name][number] | null {
  const parse: (value: unknown) => Library[Name][number] | null = PARSERS[kind]
  return parse(value)
}
const readItem = (kind: CollectionName, data: string): Library[CollectionName][number] | null => {
  try {
    return parseItem(kind, JSON.parse(data))
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

/** Keeps everything the user makes and tells JAY, in `jay.db`. Whoever has the file but not the account's key sees dates and sizes. */
export async function createLibraryStore(folder: string, safe: Safe, now: () => number = Date.now): Promise<LibraryStore> {
  const { seal } = safe
  const file = join(folder, 'jay.db')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await chmod(folder, 0o700)
  const backups = await createBackups(folder, safe, now)
  let recovery: Recovery | null = null
  let epoch = now()
  let db: DatabaseSync

  const one = <T>(sql: string, ...values: SQLInputValue[]): T | undefined => db.prepare(sql).get(...values) as T | undefined
  const many = <T>(sql: string, ...values: SQLInputValue[]): T[] => db.prepare(sql).all(...values) as unknown as T[]
  const run = (sql: string, ...values: SQLInputValue[]): void => void db.prepare(sql).run(...values)
  /** Null when it was changed by something other than JAY. */
  const opened = <T>(open: () => T): T | null => {
    try {
      return open()
    } catch (error) {
      if (!(error instanceof SealError)) throw error
      console.warn('[jay] Something in the library couldn’t be opened')
      return null
    }
  }
  const mark = (name: string): string | null => {
    const value = one<{ value: string }>('SELECT value FROM marks WHERE name = ?', name)?.value ?? null
    return value !== null && SEALED_MARKS.includes(name) ? opened(() => seal.openText(value, PLACES.mark(name))) : value
  }
  const setMark = (name: string, value: string): void =>
    run('INSERT INTO marks VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value', name, SEALED_MARKS.includes(name) ? seal.closeText(value, PLACES.mark(name)) : value)
  const titleOf = ({ kind, id, title }: Pick<Row, 'kind' | 'id' | 'title'>): string => opened(() => seal.openText(title, PLACES.title(kind, id))) ?? 'Can’t be read'
  const dataOf = ({ kind, id, data }: Pick<Row, 'kind' | 'id' | 'data'>): string | null => opened(() => seal.openText(data, PLACES.data(kind, id)))
  const pictureOf = ({ kind, id, picture }: Pick<Row, 'kind' | 'id' | 'picture'>): string | null => {
    const bytes = picture && opened(() => seal.open(picture, PLACES.picture(kind, id)))
    return bytes && pictureUrl(bytes)
  }
  /** Keyed, so nobody can test a guess against it. */
  const markOf = (item: object): string => seal.print(printOf(item))
  const rowOf = ({ kind, id }: ItemRef): Row => {
    const row = one<Row>('SELECT * FROM items WHERE kind = ? AND id = ?', kind, id)
    if (!row) throw new LibraryError('This isn’t in JAY’s memory any more.')
    return row
  }
  const readRow = (row: Pick<Row, 'kind' | 'id' | 'data'>): Library[CollectionName][number] | null => {
    const data = dataOf(row)
    return data === null ? null : readItem(row.kind, data)
  }
  const countIn = (kind: HistoryKind, data: string): number => {
    const item = readItem(kind, data)
    return item ? factsOf(kind, item as Library[HistoryKind][number]).count : 0
  }

  const addVersion = (row: Row, data: string, label: string | null, count: number, print: string): void => {
    run(
      'INSERT INTO versions (item, at, kept, label, count, print, data, refs, picture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.n, row.at, now(), label === null ? null : seal.closeText(label, PLACES.label(row.kind, row.id)), count, print, seal.close(gzipSync(data), PLACES.version(row.kind, row.id)), row.refs,
      // An older picture would show something this version doesn't have.
      row.pictured === row.at ? row.picture : null
    )
    const kept = many<{ n: number; kept: number; label: string | null }>('SELECT n, kept, label FROM versions WHERE item = ?', row.n)
    for (const n of surplus(kept, now())) run('DELETE FROM versions WHERE n = ?', n)
  }
  const lastVersion = (n: number): { kept: number; print: string } | null =>
    one<{ kept: number; print: string }>('SELECT kept, print FROM versions WHERE item = ? ORDER BY n DESC LIMIT 1', n) ?? null

  const find = (n: number, title: string, body: string): void => {
    run('DELETE FROM search WHERE rowid = ?', n)
    run('INSERT INTO search (rowid, title, body) VALUES (?, ?, ?)', n, title, body)
  }

  const put = <Name extends CollectionName>(kind: Name, item: Library[Name][number]): void => {
    const data = JSON.stringify(item)
    const { title, body, at, refs, count } = factsOf(kind, item)
    const before = one<Row>('SELECT * FROM items WHERE kind = ? AND id = ?', kind, item.id)
    const old = before ? dataOf(before) : null
    if (before && old === data && before.deleted === null) return
    if (before && old !== null && hasHistory(kind)) {
      const print = markOf(JSON.parse(old) as object)
      const oldCount = countIn(kind, old)
      if (print !== markOf(item) && isWorthKeeping({ count: oldCount, print }, count, lastVersion(before.n), now())) addVersion(before, old, null, oldCount, print)
    }
    run(
      `INSERT INTO items (kind, id, title, at, data, refs) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET title = excluded.title, at = excluded.at, data = excluded.data, refs = excluded.refs, deleted = NULL`,
      kind, item.id, seal.closeText(title, PLACES.title(kind, item.id)), at, seal.closeText(data, PLACES.data(kind, item.id)), refs
    )
    find(rowOf({ kind, id: item.id }).n, title, body)
  }

  /** Deleted pages also leave the journal, not only the database. */
  const settle = (): void => db.exec('PRAGMA wal_checkpoint(TRUNCATE)')

  const isNeeded = (ref: string): boolean =>
    one('SELECT 1 FROM items WHERE instr(refs, ?) > 0 UNION SELECT 1 FROM versions WHERE instr(refs, ?) > 0 LIMIT 1', ref, ref) !== undefined

  const purge = async (items: ItemRef[]): Promise<string[]> => {
    const gone = items.flatMap(({ kind, id }) => one<Row>('SELECT * FROM items WHERE kind = ? AND id = ?', kind, id) ?? [])
    const refs = gone.flatMap(({ n, refs: own }) => [own, ...many<{ refs: string }>('SELECT refs FROM versions WHERE item = ?', n).map((version) => version.refs)])
    // From the backups first. If that fails, the user still sees it here and can try again.
    await backups.scrub(items)
    together(db, () => {
      for (const { n } of gone) {
        run('DELETE FROM search WHERE rowid = ?', n)
        run('DELETE FROM items WHERE n = ?', n)
      }
    })
    settle()
    return [...new Set(refs.flatMap((list) => list.split('\n')))].filter((ref) => ref && !isNeeded(ref))
  }

  const library = (): Library => {
    const list = <Name extends CollectionName>(kind: Name): Library[Name] =>
      many<Pick<Row, 'kind' | 'id' | 'data'>>('SELECT kind, id, data FROM items WHERE kind = ? AND deleted IS NULL ORDER BY at DESC, n DESC', kind).flatMap((row) => readRow(row) ?? []) as Library[Name]
    return { conversations: list('conversations'), memories: list('memories'), projects: list('projects'), councils: list('councils'), designs: list('designs') }
  }
  const folders = (): Folder[] => many<Folder>('SELECT id, name FROM folders ORDER BY place').map(({ id, name }) => ({ id, name: opened(() => seal.openText(name, PLACES.folder(id))) ?? 'Can’t be read' }))
  const writeFolder = ({ id, name }: Folder, place: number): void =>
    run('INSERT INTO folders VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, place = excluded.place', id, seal.closeText(name, PLACES.folder(id)), place)
  const filing = (): Record<string, string> =>
    Object.fromEntries(many<{ id: string; folder: string }>('SELECT id, folder FROM items WHERE folder IS NOT NULL').map(({ id, folder: place }) => [id, place]))

  /** Rows written since the library was opened. A new session starts at zero, so its first backup counts as due. */
  const written = (): unknown => db.prepare('SELECT total_changes() AS n').get()?.['n']
  let backedUp: unknown = null

  /** Takes over what can still be read from a damaged file, as long as it is newer than what is here. */
  const rescue = (damaged: string): number => {
    let rescued = 0
    let source: DatabaseSync | undefined
    try {
      source = new DatabaseSync(damaged, { readOnly: true })
      for (const row of source.prepare('SELECT kind, id, data, deleted FROM items').iterate() as Iterable<Record<string, unknown>>) {
        const kind = COLLECTION_NAMES.find((name) => name === row['kind'])
        const [id, data] = [row['id'], row['data']]
        const item = kind && row['deleted'] === null && typeof id === 'string' && typeof data === 'string' ? readRow({ kind, id, data }) : null
        if (!kind || !item) continue
        const known = one<{ at: number }>('SELECT at FROM items WHERE kind = ? AND id = ?', kind, item.id)
        if (known && known.at >= factsOf(kind, item as never).at) continue
        together(db, () => put(kind, item as never))
        rescued++
      }
    } catch {
      // Reading stops at the first broken page. What came before it is safe by now.
    } finally {
      if (source?.isOpen) source.close()
    }
    return rescued
  }

  const openLibrary = (): void => {
    db = openDatabase(file, seal)
    db.exec(INDEX)
    together(db, () => {
      for (const row of many<Row>('SELECT * FROM items WHERE deleted IS NULL')) {
        const item = readRow(row)
        if (!item) continue
        const { title, body } = factsOf(row.kind, item as never)
        find(row.n, title, body)
      }
    })
  }

  const start = async (): Promise<void> => {
    try {
      openLibrary()
    } catch (error) {
      if (!(error instanceof DamagedError)) throw error
      console.warn('[jay] The library is damaged. It is set aside, and the newest sound backup takes its place.')
      const aside = await backups.setAside(file)
      const from = await backups.newestSound()
      if (from) await backups.copyOut(from.name, file)
      openLibrary()
      recovery = { type: 'damage', backup: from?.at ?? null, rescued: rescue(aside) }
    }
  }

  await start()
  const old = await importOldFiles(folder, safe)
  if (old) {
    together(db!, () => {
      for (const kind of COLLECTION_NAMES) for (const item of old.library[kind]) put(kind, item as never)
    })
    // Only once everything is safely in the database.
    await old.finish()
  }
  if (!recovery && mark('open') === 'yes') recovery = { type: 'crash', at: Number(mark('saved') ?? 0) }
  setMark('open', 'yes')

  const unsync = (): void => db.exec("DELETE FROM synced; DELETE FROM marks WHERE name LIKE 'cloud-%'")

  const swap = async (from: string | null): Promise<void> => {
    db.close()
    epoch = Math.max(now(), epoch + 1)
    for (const end of ['', '-wal', '-shm']) await rm(`${file}${end}`, { force: true })
    if (from) await rename(from, file)
    openLibrary()
    // What the backup knew about the cloud is out of date.
    unsync()
    // A backup was made while JAY was running. That isn't a crash.
    setMark('open', 'yes')
    recovery = null
  }

  const versions = (item: ItemRef): Version[] =>
    many<{ n: number; at: number; label: string | null; count: number; picture: Uint8Array | null }>(
      'SELECT n, at, label, count, picture FROM versions WHERE item = ? ORDER BY n DESC', rowOf(item).n
    ).map(({ n, at, label, count, picture }) => ({ number: n, at, label: label && opened(() => seal.openText(label, PLACES.label(item.kind, item.id))), count, picture: pictureOf({ ...item, picture }) }))

  const toBin = (kind: CollectionName, id: string): void => {
    const row = one<Row>('SELECT * FROM items WHERE kind = ? AND id = ? AND deleted IS NULL', kind, id)
    if (!row) return
    run('UPDATE items SET deleted = ? WHERE n = ?', now(), row.n)
    run('DELETE FROM search WHERE rowid = ?', row.n)
  }

  const hereOf = ({ kind, id, data, folder }: Row): Here | null => {
    const text = dataOf({ kind, id, data })
    return text === null ? null : { kind, id, data: text, folder: folders().find((entry) => entry.id === folder)?.name ?? null }
  }

  return {
    merge: createMerge({
      here: (kind, id) => {
        const row = one<Row>('SELECT * FROM items WHERE kind = ? AND id = ? AND deleted IS NULL', kind, id)
        return row ? hereOf(row) : null
      },
      allHere: () => many<Row>('SELECT * FROM items WHERE deleted IS NULL ORDER BY n').flatMap((row) => hereOf(row) ?? []),
      folderCalled: (name) => {
        const known = folders()
        const id = known.find((entry) => entry.name === name)?.id ?? randomUUID()
        if (!known.some((entry) => entry.id === id)) writeFolder({ id, name }, known.length)
        return id
      },
      print: (data, place) => seal.print(createHash('sha256').update(`${place ?? ''}\n${data}`).digest('hex')),
      one, many, run, mark, setMark, toBin, purge,
      together: (work) => together(db, work),
      parse: parseItem,
      put: (kind, item) => put(kind, item as never)
    }),
    filed: () => ({ folders: folders(), filing: filing() }),
    unsync,
    load() {
      const pictures = Object.fromEntries(
        many<Pick<Row, 'kind' | 'id' | 'picture'> & { pictured: number }>('SELECT kind, id, picture, pictured FROM items WHERE picture IS NOT NULL AND deleted IS NULL').flatMap((row): [string, Picture][] => {
          const url = pictureOf(row)
          return url ? [[row.id, { url, at: row.pictured }]] : []
        })
      )
      const saved = mark('session')
      const reply: LibraryLoad = {
        epoch, library: library(), folders: folders(), filing: filing(), pictures, recovery,
        session: recovery && saved ? (JSON.parse(saved) as SessionMark) : null
      }
      recovery = null
      return reply
    },

    async save({ epoch: from, name, put: items, remove }) {
      // The window still had the library from before a restore.
      if (from !== epoch) return
      const parsed = items.map((item) => parseItem(name, item))
      telling(() =>
        together(db, () => {
          for (const item of parsed) if (item) put(name, item)
          if (name !== 'memories') {
            for (const id of remove) toBin(name, id)
          }
          setMark('saved', String(now()))
        })
      )
      if (name === 'memories' && remove.length > 0) await purge(remove.map((id) => ({ kind: name, id })))
      if (parsed.includes(null)) throw new TypeError(`Invalid entry in ${name}`)
    },

    memoriesFor: (question) => chooseMemories(library().memories, question),

    recall(question, conversation) {
      const own = conversation ? [{ kind: 'conversations' as const, id: conversation }] : []
      const related = relatedTo(db, question, ['conversations', 'councils', 'projects', 'designs'], own, 6)
      const wanted = [...related, ...many<ItemRef>("SELECT kind, id FROM items WHERE kind IN ('projects', 'designs') AND deleted IS NULL ORDER BY at DESC LIMIT 5")]
      const work = [...new Map(wanted.map((ref) => [`${ref.kind} ${ref.id}`, ref])).values()].flatMap(({ kind, id }): Work[] => {
        if (!hasHistory(kind)) return []
        const row = rowOf({ kind, id })
        const item = readRow(row)
        if (!item) return []
        const place = folders().find((entry) => entry.id === row.folder)?.name ?? null
        const count = factsOf(kind, item as never).count
        return count === 0 ? [] : [{ kind, id, title: titleOf(row), at: row.at, folder: place, about: 'about' in item ? (item.about ?? '') : '', count }]
      })
      const talks = related.filter(({ kind }) => !hasHistory(kind)).slice(0, 3)
      return recollect(question, { related: [...talks, ...related.filter(({ kind }) => hasHistory(kind))], work, now: new Date(now()) })
    },

    search: (query) => searchLibrary(db, query),
    setSession: (session) => setMark('session', JSON.stringify(session)),

    setFolders(next) {
      together(db, () => {
        for (const { id } of folders()) if (!next.some((entry) => entry.id === id)) run('DELETE FROM folders WHERE id = ?', id)
        for (const [place, { id, name }] of next.entries()) {
          writeFolder({ id, name }, place)
        }
      })
    },
    file: (items, place) => together(db, () => items.forEach(({ kind, id }) => run('UPDATE items SET folder = ? WHERE kind = ? AND id = ?', place, kind, id))),
    setPicture: ({ kind, id }, picture, at) => {
      const sealed = seal.close(picture, PLACES.picture(kind, id))
      run('UPDATE items SET picture = ?, pictured = ? WHERE kind = ? AND id = ?', sealed, at, kind, id)
      // A version may have been kept before its picture was ready.
      run('UPDATE versions SET picture = ? WHERE at = ? AND picture IS NULL AND item = (SELECT n FROM items WHERE kind = ? AND id = ?)', sealed, at, kind, id)
    },

    versions,
    version(number) {
      const row = one<{ kind: HistoryKind; id: string; data: Uint8Array }>('SELECT items.kind, items.id, versions.data FROM versions JOIN items ON items.n = versions.item WHERE versions.n = ?', number)
      const data = row && opened(() => seal.open(row.data, PLACES.version(row.kind, row.id)))
      const item = row && data ? readItem(row.kind, gunzipSync(data).toString('utf8')) : null
      if (!item) throw new LibraryError('This version isn’t there any more.')
      return item as Library[HistoryKind][number]
    },
    keepVersion(item, label) {
      const row = rowOf(item)
      if (!hasHistory(row.kind)) throw new LibraryError('This has no versions.')
      const data = dataOf(row)
      if (data === null) throw new LibraryError('This can’t be read any more.')
      const print = markOf(JSON.parse(data) as object)
      const count = countIn(row.kind, data)
      if (label !== null || lastVersion(row.n)?.print !== print) together(db, () => addVersion(row, data, label, count, print))
      return versions(item)
    },
    removeVersion(number) {
      run('DELETE FROM versions WHERE n = ?', number)
      settle()
    },

    restore(ref) {
      const row = rowOf(ref)
      const item = readRow(row)
      if (!item) throw new LibraryError('This can’t be read any more.')
      together(db, () => {
        run('UPDATE items SET deleted = NULL WHERE n = ?', row.n)
        find(row.n, titleOf(row), factsOf(row.kind, item as never).body)
      })
      return item
    },
    purge,
    expire: async () => {
      const expired = many<ItemRef>('SELECT kind, id FROM items WHERE deleted < ?', now() - BIN_DAYS * DAY_MS)
      return expired.length > 0 ? purge(expired) : []
    },
    async wipe(kind) {
      if (kind !== 'all') {
        const refs = await purge(many<ItemRef>('SELECT kind, id FROM items WHERE kind = ?', kind))
        epoch = Math.max(now(), epoch + 1)
        return refs
      }
      const refs = [...many<{ refs: string }>('SELECT refs FROM items'), ...many<{ refs: string }>('SELECT refs FROM versions')]
      await backups.removeAll()
      await swap(null)
      return [...new Set(refs.flatMap((row) => row.refs.split('\n')))].filter(Boolean)
    },

    async overview() {
      const count = (sql: string, ...values: SQLInputValue[]): number => one<{ total: number }>(`SELECT count(*) AS total FROM ${sql}`, ...values)?.total ?? 0
      const live = (kind: CollectionName): number => count('items WHERE kind = ? AND deleted IS NULL', kind)
      const bin = many<Row>('SELECT * FROM items WHERE deleted IS NOT NULL ORDER BY deleted DESC').map(
        ({ kind, id, title, deleted }): BinEntry => ({ kind, id, title: titleOf({ kind, id, title }), deletedAt: deleted ?? 0 })
      )
      const { bytes } = one<{ bytes: number }>('SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()') ?? { bytes: 0 }
      return {
        counts: { conversations: live('conversations'), memories: live('memories'), projects: live('projects'), councils: live('councils'), designs: live('designs') },
        versions: count('versions'),
        bytes,
        backups: await backups.list(),
        bin
      }
    },
    needs: isNeeded,
    one(ref) {
      const item = readRow(rowOf(ref))
      if (!item) throw new LibraryError('This can’t be read any more.')
      return item
    },
    all: () => ({ ...library(), folders: folders(), filing: filing() }),
    backUp: (kind) => backups.make(db, kind),
    async tend() {
      const changes = written()
      if (await backups.tend(() => backups.make(db, 'auto'), changes !== backedUp)) backedUp = changes
    },
    copyTo: (target) => backups.copy(db, target),
    async replaceWith(source, own) {
      // Checked in full before anything here is touched.
      const draft = join(folder, 'incoming.db')
      await backups.bring(source, draft, own)
      await backups.make(db, 'before')
      await swap(draft)
    },
    backups,
    interrupted: () => {
      recovery = { type: 'crash', at: Number(mark('saved') ?? 0) }
    },
    close() {
      if (!db.isOpen) return
      setMark('open', 'no')
      settle()
      db.close()
    }
  }
}
