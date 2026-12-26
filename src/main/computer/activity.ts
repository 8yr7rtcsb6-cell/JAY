import { randomUUID } from 'node:crypto'
import { OUTCOMES, PERMISSION_IDS, type Activity, type PermissionId } from '@shared/computer'
import type { JsonFile } from '../services/jsonFile'
import { isRecord } from '../services/guards'
import { ComputerError } from './error'

/** What takes a change back. Paths stay in the main process. */
export type Undo = { do: 'move'; from: string; to: string } | { do: 'remove-folders'; paths: string[] }
interface Entry extends Omit<Activity, 'undo'> {
  undo?: Undo
}

const KEEP = 2000
const KEEP_MS = 180 * 24 * 60 * 60_000

const isPath = (value: unknown): value is string => typeof value === 'string' && value.length > 0
function parseUndo(value: unknown): Undo | undefined {
  if (!isRecord(value)) return undefined
  const { from, to, paths } = value
  if (value['do'] === 'move' && isPath(from) && isPath(to)) return { do: 'move', from, to }
  if (value['do'] === 'remove-folders' && Array.isArray(paths) && paths.every(isPath)) return { do: 'remove-folders', paths }
  return undefined
}
function parseEntry(value: unknown): Entry | [] {
  if (!isRecord(value)) return []
  const { id, at, text, by, note, permission } = value
  const outcome = OUTCOMES.find((entry) => entry === value['outcome'])
  if (typeof id !== 'string' || typeof at !== 'number' || typeof text !== 'string' || typeof by !== 'string' || !outcome) return []
  const undo = parseUndo(value['undo'])
  return { id, at, text, by, outcome, permission: PERMISSION_IDS.find((entry) => entry === permission) ?? null, ...(typeof note === 'string' ? { note } : {}), ...(undo ? { undo } : {}) }
}

export interface ActivityLog {
  /** Writes down that something is about to happen, and is done once that is on the disk. No log, no action. */
  begin: (permission: PermissionId | null, text: string, by: string) => Promise<string>
  end: (id: string, outcome: Activity['outcome'], more?: { note?: string; undo?: Undo }) => Promise<void>
  /** Both at once, for what was only noted. */
  note: (permission: PermissionId | null, text: string, by: string, outcome: Activity['outcome'], note?: string) => Promise<void>
  undoOf: (id: string) => Undo | undefined
  undone: (id: string) => Promise<void>
  list: () => Activity[]
  clear: () => Promise<void>
}

export async function createActivityLog(file: JsonFile, now: () => number): Promise<ActivityLog> {
  const saved = await file.read()
  let entries: Entry[] = (Array.isArray(saved) ? saved : []).flatMap(parseEntry)
  const save = async (): Promise<void> => {
    entries = entries.filter(({ at }) => now() - at < KEEP_MS).slice(-KEEP)
    await file.write(entries)
  }
  const add = async (entry: Omit<Entry, 'id' | 'at'>): Promise<string> => {
    const id = randomUUID()
    entries = [...entries, { id, at: now(), ...entry }]
    try {
      await save()
    } catch (error) {
      entries = entries.filter((known) => known.id !== id)
      console.warn('[jay] could not write the activity log', error)
      throw new ComputerError('JAY couldn’t write this down in its activity log, so it did nothing. Check that there’s room on the disk.')
    }
    return id
  }
  const patch = (id: string, change: (entry: Entry) => Entry): Promise<void> => {
    entries = entries.map((entry) => (entry.id === id ? change(entry) : entry))
    return save()
  }
  return {
    begin: (permission, text, by) => add({ permission, text, by, outcome: 'started' }),
    end: (id, outcome, more) => patch(id, (entry) => ({ ...entry, outcome, ...more })),
    note: async (permission, text, by, outcome, note) => void (await add({ permission, text, by, outcome, ...(note ? { note } : {}) })),
    undoOf: (id) => entries.find((entry) => entry.id === id)?.undo,
    undone: (id) => patch(id, ({ undo: _, ...entry }) => ({ ...entry, note: 'Undone' })),
    list: () => entries.map(({ undo, ...entry }) => ({ ...entry, undo: undo !== undefined })).toReversed(),
    async clear() {
      entries = []
      await add({ permission: null, text: 'Cleared the activity log', by: 'You', outcome: 'done' })
    }
  }
}
