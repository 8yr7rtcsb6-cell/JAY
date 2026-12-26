import { createHash, randomUUID } from 'node:crypto'
import type { SQLInputValue } from 'node:sqlite'
import type { CloudCopyResult } from '@shared/cloudCopy'
import type { CollectionName, Library } from '@shared/types'
import { COLLECTION_NAMES } from '../services/collections'
import type { OutgoingItem, PushAnswer, RemoteItem } from './remote'

/** Marks something that is deleted on both sides. */
const GONE = 'gone'
/** The database takes 5 MB for one item. */
const MOST_BYTES = 4_900_000

type Item = Library[CollectionName][number]
export type Merged = Pick<CloudCopyResult, 'put' | 'remove' | 'doubled' | 'tooNew'>

export interface Waiting extends OutgoingItem {
  kind: CollectionName
  bytes: number
  print: string
}

export interface Merge {
  /** Another account or another choice of kinds starts from the beginning. */
  begin: (account: string, kinds: CollectionName[]) => void
  cursor: () => number
  /** Takes over what other computers changed. What both sides changed is kept twice, so no work is lost. */
  take: (rows: RemoteItem[]) => Promise<Merged>
  /** What this computer changed and the cloud doesn't have. */
  waiting: () => { items: Waiting[]; tooLarge: number }
  sent: (items: Waiting[], answers: PushAnswer[]) => void
}

interface Dependencies {
  one: <T>(sql: string, ...values: SQLInputValue[]) => T | undefined
  many: <T>(sql: string, ...values: SQLInputValue[]) => T[]
  run: (sql: string, ...values: SQLInputValue[]) => void
  together: <T>(run: () => T) => T
  mark: (name: string) => string | null
  setMark: (name: string, value: string) => void
  parse: (kind: CollectionName, value: unknown) => Item | null
  put: (kind: CollectionName, item: Item) => void
  toBin: (kind: CollectionName, id: string) => void
  purge: (items: { kind: CollectionName; id: string }[]) => Promise<unknown>
}

const printOf = (data: string, folder: string | null): string => createHash('sha256').update(`${folder ?? ''}\n${data}`).digest('hex')

/** The same text for the same content, whatever the order of its fields and whenever it was saved. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (key, entry: unknown) =>
    key === 'updatedAt' ? undefined : entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))) : entry
  )

/** Postgres can't hold the character with number zero. */
const withoutZero = (_: string, value: unknown): unknown => (typeof value === 'string' ? value.replaceAll('\0', '') : value)

/** The copy from this computer gets a new id and says where it is from. */
function renamed(item: Item): Item {
  const note = (text: string): string => `${text} (from this computer)`
  const copy = { ...item, id: randomUUID() }
  if ('name' in copy) return { ...copy, name: note(copy.name) }
  if ('title' in copy) return { ...copy, title: note(copy.title) }
  return copy
}

/** Works on the tables of the library. `synced` holds what both sides agreed on last. */
export function createMerge({ one, many, run, together, mark, setMark, parse, put, toBin, purge }: Dependencies): Merge {
  const kinds = (): CollectionName[] => {
    const saved = mark('cloud-kinds')?.split(',') ?? []
    return COLLECTION_NAMES.filter((name) => saved.includes(name))
  }
  const agree = (kind: string, id: string, revision: number, print: string): void =>
    run('INSERT INTO synced VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET revision = excluded.revision, print = excluded.print', kind, id, revision, print)
  const agreed = (kind: string, id: string) => one<{ revision: number; print: string }>('SELECT revision, print FROM synced WHERE kind = ? AND id = ?', kind, id)
  const here = (kind: string, id: string) =>
    one<{ data: string; folder: string | null }>('SELECT data, (SELECT name FROM folders WHERE folders.id = items.folder) AS folder FROM items WHERE kind = ? AND id = ? AND deleted IS NULL', kind, id)
  const file = (kind: string, id: string, name: string | null): void => {
    let folder = name === null ? null : one<{ id: string }>('SELECT id FROM folders WHERE name = ?', name)?.id
    if (folder === undefined && name !== null) {
      folder = randomUUID()
      run('INSERT INTO folders VALUES (?, ?, (SELECT count(*) FROM folders))', folder, name)
    }
    run('UPDATE items SET folder = ? WHERE kind = ? AND id = ?', folder ?? null, kind, id)
  }

  return {
    begin(account, wanted) {
      const list = COLLECTION_NAMES.filter((name) => wanted.includes(name)).join(',')
      together(() => {
        if (mark('cloud-account') !== account) {
          run('DELETE FROM synced')
          setMark('cloud-account', account)
          setMark('cloud-cursor', '0')
        }
        if (mark('cloud-kinds') !== list) {
          setMark('cloud-kinds', list)
          setMark('cloud-cursor', '0')
        }
      })
    },
    cursor: () => Number(mark('cloud-cursor') ?? 0),

    async take(rows) {
      const merged: Merged = { put: {}, remove: [], doubled: 0, tooNew: 0 }
      const forget: { kind: CollectionName; id: string }[] = []
      const wanted = kinds()
      let cursor = Number(mark('cloud-cursor') ?? 0)
      let mayPass = true
      const show = (kind: CollectionName, item: Item): void => {
        const list = (merged.put[kind] ?? []) as Item[]
        merged.put = { ...merged.put, [kind]: [...list.filter(({ id }) => id !== item.id), item] }
      }

      const takeOne = (kind: CollectionName, { id, revision, folder, data }: RemoteItem): boolean => {
        const last = agreed(kind, id)
        if (last && last.revision >= revision) return true
        const local = here(kind, id)
        const changed = local !== undefined && last?.print !== printOf(local.data, local.folder)
        if (data === null) {
          agree(kind, id, revision, GONE)
          // Deleted there and changed here: the change is worth more, and goes out again.
          if (changed || !local) return true
          if (kind === 'memories') forget.push({ kind, id })
          else toBin(kind, id)
          merged.remove.push({ kind, id })
          return true
        }
        const item = parse(kind, data)
        if (!item || item.id !== id) return false
        if (local && changed && (canonical(JSON.parse(local.data)) !== canonical(item) || local.folder !== folder)) {
          const mine = parse(kind, JSON.parse(local.data))
          if (mine && canonical(mine) !== canonical(item)) {
            const copy = renamed(mine)
            put(kind, copy)
            file(kind, copy.id, local.folder)
            show(kind, copy)
            merged.doubled++
          }
        }
        put(kind, item)
        file(kind, id, folder)
        const now = here(kind, id)
        if (now) agree(kind, id, revision, printOf(now.data, now.folder))
        if (now?.data !== local?.data) show(kind, item)
        return true
      }

      together(() => {
        for (const row of rows) {
          const kind = wanted.find((name) => name === row.kind)
          if (kind && !takeOne(kind, row)) {
            // Asked for again every time, until JAY can read it.
            merged.tooNew++
            mayPass = false
          }
          if (mayPass) cursor = row.revision
        }
        setMark('cloud-cursor', String(cursor))
      })
      if (forget.length > 0) await purge(forget)
      return merged
    },

    waiting() {
      const list = kinds()
      const known = new Map(many<{ kind: CollectionName; id: string; revision: number; print: string }>('SELECT * FROM synced').map((row) => [`${row.kind} ${row.id}`, row]))
      const items: Waiting[] = []
      let tooLarge = 0
      const rows = many<{ kind: CollectionName; id: string; data: string; folder: string | null }>(
        'SELECT kind, id, data, (SELECT name FROM folders WHERE folders.id = items.folder) AS folder FROM items WHERE deleted IS NULL ORDER BY n'
      )
      for (const { kind, id, data, folder } of rows) {
        const last = known.get(`${kind} ${id}`)
        known.delete(`${kind} ${id}`)
        const print = printOf(data, folder)
        if (!list.includes(kind) || last?.print === print) continue
        const bytes = Buffer.byteLength(data)
        if (bytes > MOST_BYTES) tooLarge++
        else items.push({ kind, id, base: last?.revision ?? 0, folder, data: JSON.parse(data, withoutZero), bytes, print })
      }
      for (const { kind, id, revision, print } of known.values()) {
        if (list.includes(kind) && print !== GONE) items.push({ kind, id, base: revision, folder: null, data: null, bytes: 0, print: GONE })
      }
      return { items, tooLarge }
    },

    sent(items, answers) {
      const prints = new Map(items.map((item) => [`${item.kind} ${item.id}`, item.print]))
      together(() => {
        for (const { kind, id, revision, accepted } of answers) {
          const print = prints.get(`${kind} ${id}`)
          if (accepted && print) agree(kind, id, revision, print)
        }
      })
    }
  }
}
