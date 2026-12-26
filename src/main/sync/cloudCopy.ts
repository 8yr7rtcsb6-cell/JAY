import type { CloudCopyResult, CloudCopySettings, CloudCopyState } from '@shared/cloudCopy'
import type { LibraryStore } from '../memory/store'
import type { Waiting } from './merge'
import { CloudCopyError, type Remote } from './remote'

const BATCH_BYTES = 2_000_000
const BATCH_ITEMS = 200
/** Another computer may write in between. Then it goes round once more, but not for ever. */
const MOST_ROUNDS = 4

export interface CloudCopy {
  state: () => Promise<CloudCopyState>
  signOut: () => Promise<CloudCopyState>
  sync: () => Promise<CloudCopyResult>
  /** Deletes everything in the cloud and signs out. False when the user said no. */
  erase: () => Promise<boolean>
}

interface Dependencies {
  remote: Remote
  library: LibraryStore
  settings: () => CloudCopySettings
  /** Waits for backups and restores, so the database isn't exchanged in the middle. */
  inTurn: <T>(run: () => Promise<T>) => Promise<T>
  approve: () => Promise<boolean>
  /** Why JAY's administrator doesn't let it be used, or null. Deleting the copy always works. */
  blocked?: () => string | null
  now: () => number
}

function* batches(items: Waiting[]): Generator<Waiting[]> {
  let batch: Waiting[] = []
  let bytes = 0
  for (const item of items) {
    if (batch.length > 0 && (batch.length === BATCH_ITEMS || bytes + item.bytes > BATCH_BYTES)) {
      yield batch
      batch = []
      bytes = 0
    }
    batch.push(item)
    bytes += item.bytes
  }
  if (batch.length > 0) yield batch
}

/** Keeps the library here and the copy in Supabase alike. JAY never waits for it: it works from its own file. */
export function createCloudCopy({ remote, library, settings, inTurn, approve, now, blocked = () => null }: Dependencies): CloudCopy {
  let at: number | null = null
  const state = async (): Promise<CloudCopyState> => ({ account: (await remote.account())?.email ?? null, at })

  const run = async (): Promise<CloudCopyResult> => {
    const account = await remote.account()
    if (!account) throw new CloudCopyError('Sign in first.')
    const reason = blocked()
    if (reason) throw new CloudCopyError(reason)
    const { merge } = library
    merge.begin(account.id, settings().kinds)
    const result: Pick<CloudCopyResult, 'put' | 'remove' | 'sent' | 'doubled' | 'tooLarge' | 'tooNew'> = { put: {}, remove: [], sent: 0, doubled: 0, tooLarge: 0, tooNew: 0 }

    const pullAll = async (): Promise<void> => {
      result.tooNew = 0
      let after = merge.cursor()
      for (;;) {
        const rows = await remote.pull(after)
        const last = rows.at(-1)
        if (!last) return
        const { put, remove, doubled, tooNew } = await merge.take(rows)
        for (const [kind, items] of Object.entries(put)) {
          const ids = new Set(items.map(({ id }) => id))
          const before = (result.put[kind as keyof typeof put] ?? []) as typeof items
          result.put = { ...result.put, [kind]: [...before.filter(({ id }) => !ids.has(id)), ...items] }
        }
        result.remove.push(...remove)
        result.doubled += doubled
        result.tooNew += tooNew
        after = last.revision
      }
    }

    for (let round = 0; round < MOST_ROUNDS; round++) {
      await pullAll()
      const { items, tooLarge } = merge.waiting()
      result.tooLarge = tooLarge
      let refused = 0
      for (const batch of batches(items)) {
        const answers = await remote.push(batch.map(({ kind, id, base, folder, data }) => ({ kind, id, base, folder, data })))
        merge.sent(batch, answers)
        refused += answers.filter(({ accepted }) => !accepted).length
      }
      result.sent += items.length - refused
      if (refused === 0) break
    }
    at = now()
    const { folders, filing } = library.filed()
    return { ...result, folders, filing, state: await state() }
  }

  return {
    state,
    async signOut() {
      await remote.signOut()
      at = null
      return state()
    },
    sync: () => inTurn(run),
    async erase() {
      if (!(await approve())) return false
      await remote.erase()
      library.unsync()
      await remote.signOut()
      at = null
      return true
    }
  }
}
