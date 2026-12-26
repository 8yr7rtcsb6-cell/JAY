import { LIBRARY_LIMITS, type ExportWhat, type Folder, type ItemRef, type SessionMark } from '@shared/library'
import type { CollectionName } from '@shared/types'
import { COLLECTION_NAMES } from '../services/collections'
import { isRecord } from '../services/guards'
import { isPicture } from './records'

/** What the window sends about the library is checked here before anything uses it. */

function fail(what: string): never {
  throw new TypeError(`Invalid ${what}`)
}
const text = (value: unknown, limit: number, what: string): string => (typeof value === 'string' && value.length <= limit ? value : fail(what))
const idOf = (value: unknown): string => text(value, 64, 'id') || fail('id')
const nameOf = (value: unknown, limit: number): string => text(value, limit, 'name').trim() || fail('name')
const kindOf = (value: unknown): CollectionName => COLLECTION_NAMES.find((name) => name === value) ?? fail('collection')
const listOf = <T>(value: unknown, read: (entry: unknown) => T, limit = 100_000): T[] => (Array.isArray(value) && value.length <= limit ? value.map(read) : fail('list'))
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : fail('request'))

export const parseRef = (value: unknown): ItemRef => ({ kind: kindOf(record(value)['kind']), id: idOf(record(value)['id']) })
export const parseRefs = (value: unknown): ItemRef[] => listOf(value, parseRef)
export const parseVersion = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fail('version'))
export const parseQuery = (value: unknown): string => text(value, 500, 'search')
export const parseBackupName = (value: unknown): string => nameOf(value, 60)

export function parseSave(value: unknown): { epoch: number; name: CollectionName; put: unknown[]; remove: string[] } {
  const { epoch, name, put, remove } = record(value)
  return { epoch: typeof epoch === 'number' ? epoch : fail('save'), name: kindOf(name), put: listOf(put, (item) => item), remove: listOf(remove, idOf) }
}
export function parseSession(value: unknown): SessionMark {
  const { section, conversation, project, design, draft } = record(value)
  return {
    section: text(section, 40, 'section'),
    conversation: text(conversation, 64, 'conversation'),
    project: text(project, 64, 'project'),
    design: design === null ? null : idOf(design),
    draft: text(draft, LIBRARY_LIMITS.draft, 'draft')
  }
}
export function parseFolderList(value: unknown): Folder[] {
  const folders = listOf(value, (entry) => ({ id: idOf(record(entry)['id']), name: nameOf(record(entry)['name'], LIBRARY_LIMITS.name) }), LIBRARY_LIMITS.folders)
  return new Set(folders.map(({ id }) => id)).size === folders.length ? folders : fail('folders')
}
export function parseFiling(value: unknown): { items: ItemRef[]; folder: string | null } {
  const { items, folder } = record(value)
  return { items: parseRefs(items), folder: folder === null ? null : idOf(folder) }
}
export function parsePicture(value: unknown): { item: ItemRef; picture: Uint8Array; at: number } {
  const { item, picture, at } = record(value)
  if (!isPicture(picture) || typeof at !== 'number' || !Number.isSafeInteger(at)) return fail('picture')
  return { item: parseRef(item), picture, at }
}
export function parseKeep(value: unknown): { item: ItemRef; label: string | null } {
  const { item, label } = record(value)
  return { item: parseRef(item), label: label === null ? null : nameOf(label, LIBRARY_LIMITS.label) }
}
export const parseWhat = (value: unknown): ExportWhat => (value === 'all' ? 'all' : typeof value === 'string' ? kindOf(value) : parseRef(value))
export const parseWipe = (value: unknown): CollectionName | 'all' => (value === 'all' ? 'all' : kindOf(value))

/** A password or recovery code for a backup. The message never repeats it. */
export function parseSecret(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) throw new TypeError('Not a password')
  return value
}
