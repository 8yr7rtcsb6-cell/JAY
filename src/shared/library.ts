import type { AssetReply } from './assets'
import type { CollectionName, Library } from './types'

export const HISTORY_KINDS = ['projects', 'designs'] as const
/** What has older versions, folders and pictures. */
export type HistoryKind = (typeof HISTORY_KINDS)[number]

export interface ItemRef {
  kind: CollectionName
  id: string
}

export interface Folder {
  id: string
  name: string
}

/** Where the user was, to go back there after a crash. */
export interface SessionMark {
  section: string
  conversation: string
  project: string
  design: string | null
  draft: string
}

export interface Picture {
  /** A data URL. */
  url: string
  /** The `updatedAt` of what it shows. */
  at: number
}

/** What to tell the user after something went wrong. */
export type Recovery =
  /** JAY or its window stopped without closing. `at` is the last save. */
  | { type: 'crash'; at: number }
  /** The database was damaged. `backup` is null when there was none. */
  | { type: 'damage'; backup: number | null; rescued: number }

export interface LibraryLoad {
  /** Goes along with every save. After a restore, saves from before it are refused. */
  epoch: number
  library: Library
  folders: Folder[]
  /** Item id to folder id. */
  filing: Record<string, string>
  pictures: Record<string, Picture>
  /** Only after a crash. */
  session: SessionMark | null
  recovery: Recovery | null
}

export interface LibraryChange<Name extends CollectionName = CollectionName> {
  epoch: number
  name: Name
  put: Library[Name]
  /** Memories are gone for good. Everything else goes to the bin. */
  remove: string[]
}

export interface Version {
  number: number
  /** When the work looked like this. */
  at: number
  /** Null when JAY kept it by itself. */
  label: string | null
  /** Objects or parts. */
  count: number
  picture: string | null
}

export interface BinEntry extends ItemRef {
  title: string
  deletedAt: number
}
export const BIN_DAYS = 30

export interface SearchHit extends ItemRef {
  title: string
  /** The words around the match. */
  text: string
  at: number
}

export type BackupKind = 'auto' | 'manual' | 'before' | 'damaged' | 'old'
export interface Backup {
  name: string
  kind: BackupKind
  at: number
  bytes: number
}

export interface LibraryOverview {
  counts: Record<CollectionName, number>
  versions: number
  bytes: number
  backups: Backup[]
  bin: BinEntry[]
}

export type LibraryReply<T> = AssetReply<T>
export type ExportWhat = 'all' | CollectionName | ItemRef

export const LIBRARY_LIMITS = { folders: 200, name: 80, label: 80, about: 500, memory: 500, picture: 200_000, draft: 20_000 }

export const KIND_NAMES: Record<CollectionName, { one: string; many: string }> = {
  memories: { one: 'memory', many: 'memories' },
  conversations: { one: 'conversation', many: 'conversations' },
  projects: { one: '3D scene', many: '3D scenes' },
  designs: { one: 'CAD design', many: 'CAD designs' },
  councils: { one: 'council', many: 'councils' }
}

/** `locked`: the backup is from another account and needs its password or recovery code. */
export type BackupOpened = 'done' | 'cancelled' | 'locked'
