/** New versions of JAY. The main process looks for them, the window shows what it found. */

export type UpdatePhase =
  /** Nothing newer, or nobody has looked yet. */
  | 'none'
  | 'looking'
  | 'fetching'
  /** Everything is here and checked. A restart puts it to use. */
  | 'ready'
  /** Something changed that only the installer can bring. */
  | 'installer'

export interface UpdateView {
  /** Why this JAY can't update itself, or null. */
  unable: string | null
  version: string
  phase: UpdatePhase
  /** The newer version, once one is known. */
  latest: string | null
  notes: string
  /** Bytes, while fetching and afterwards. */
  got: number
  size: number
  /** When JAY last heard from the server. */
  lookedAt: number | null
  /** What went wrong the last time. */
  problem: string | null
  /** JAY went back to an earlier version by itself. */
  wentBack: { from: string; to: string } | null
  /** Where the installers are, or null while there is no such place. */
  page: string | null
}
