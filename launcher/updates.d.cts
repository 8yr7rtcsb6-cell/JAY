export interface ReleaseFile {
  path: string
  size: number
  sha256: string
}
/** One download: its files one after the other, compressed together. */
export interface ReleasePart {
  name: string
  size: number
  sha256: string
  files: ReleaseFile[]
}
export interface Release {
  version: string
  base: string
  at: number
  notes: string
  parts: ReleasePart[]
}
export interface UpdateState {
  use: string | null
  earlier: string | null
  starts: number
  proven: boolean
  bad: string[]
  /** JAY went back by itself, until somebody has seen it. */
  last: { from: string; to: string; at: number } | null
}
export interface Placed {
  version: string
  root: string
  sums: Map<string, string>
}
export interface Updates {
  state: () => UpdateState
  begin: () => Placed | null
  running: (root: string) => Placed | null
  healthy: () => void
  ended: () => void
  place: (version: string) => string
  isWhole: (version: string) => boolean
  use: (version: string) => void
  back: () => void
  canGoBack: () => boolean
  seen: () => void
}
export function createUpdates(options: { folder: string; installed: { version: string; base: string }; key: string; now?: () => number }): Updates
export function openRelease(text: string, key: string): Release
export function isNewer(version: string, than: string): boolean
export function hash(content: string | Uint8Array): string
export const PURPOSE: string
export const NEW_TRIES: number
export const TRIES: number
export const MOST_BYTES: number
