export interface Trial {
  repair: string
  since: number
  starts: number
}
/** What the launcher did by itself, until somebody has seen it. */
export interface LaunchNote {
  what: 'undone' | 'restored' | 'safe'
  at: number
  repair?: string
  /** Files that were changed since, and stayed as they are. */
  left?: string[]
  /** When the version that is back last worked. */
  from?: number
}
export interface LaunchState {
  starts: number
  restarts: number[]
  trial: Trial | null
  bad: string[]
  last: LaunchNote | null
}
export interface ChangedFile {
  path: string
  text: string
}
export interface KeptVersion {
  name: string
  build: string
  at: number
}
export interface Guard {
  state: () => LaunchState
  versions: () => KeptVersion[]
  candidate: () => KeptVersion | null
  buildNow: () => string | null
  keepGood: () => void
  begin: () => { safe: boolean; last: LaunchNote | null }
  healthy: () => void
  ended: () => void
  mayRestart: () => boolean
  restartsLeft: () => number
  seen: () => void
  backUp: (id: string, files: ChangedFile[], nextBuild: string | null) => void
  hasBackup: (id: string) => boolean
  dropBackup: (id: string) => void
  install: (id: string, files: ChangedFile[], nextBuild: string) => void
  undo: (id: string) => string[]
  endTrial: () => void
  restore: () => number | null
}
export function createGuard(options: { folder: string; root: string; canRestore: boolean; now?: () => number }): Guard
export function isRepairable(path: string): boolean
export function hash(content: string | Uint8Array): string
export const FAILED_STARTS: number
export const RESTARTS: number
