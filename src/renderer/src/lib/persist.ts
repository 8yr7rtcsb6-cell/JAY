import type { CollectionName, Library } from '@shared/types'
import { useUi } from '@/stores/ui'

/** Waits for a pause, so dragging doesn't write each step. */
const DELAY_MS = 300
/** But never longer than this, so a crash takes no more than a moment. */
const MOST_MS = 1500
const RETRY_MS = 5000

type Item = Library[CollectionName][number]
interface Waiting {
  timer: number
  /** When the first unsaved change came in. */
  since: number
  save: () => Promise<void>
}

let epoch = 0
/** What the disk has, item by item. Items are never changed in place, so comparing them is enough. */
const saved = new Map<CollectionName, Map<string, Item>>()
const waiting = new Map<CollectionName, Waiting>()
const running = new Set<Promise<void>>()

export function startPersist(from: number, library: Library): void {
  epoch = from
  for (const [name, items] of Object.entries(library) as [CollectionName, Item[]][]) {
    saved.set(name, new Map(items.map((item) => [item.id, item])))
  }
}

/** Saves what changed in a collection shortly after its last change. */
export function persist<Name extends CollectionName>(name: Name, items: Library[Name], delay = DELAY_MS): void {
  const before = waiting.get(name)
  clearTimeout(before?.timer)
  const since = before?.since ?? Date.now()

  const send = async (): Promise<void> => {
    const old = saved.get(name) ?? new Map<string, Item>()
    const next = new Map<string, Item>(items.map((item) => [item.id, item]))
    const put = items.filter((item) => old.get(item.id) !== item) as Library[Name]
    const remove = [...old.keys()].filter((id) => !next.has(id))
    if (put.length === 0 && remove.length === 0) return
    saved.set(name, next)
    try {
      await window.jay.library.save({ epoch, name, put, remove })
      useUi.setState({ saveFailed: false, savedAt: Date.now() })
    } catch (error) {
      console.error(`Could not save ${name}`, error)
      // So the next attempt sends them again.
      const now = saved.get(name)
      for (const { id } of put) now?.delete(id)
      for (const id of remove) {
        const item = old.get(id)
        if (item) now?.set(id, item)
      }
      useUi.setState({ saveFailed: true })
      if (!waiting.has(name)) persist(name, items, RETRY_MS)
    }
  }
  const save = (): Promise<void> => {
    waiting.delete(name)
    const work = send().finally(() => running.delete(work))
    running.add(work)
    return work
  }
  const wait = Math.max(0, Math.min(delay, delay === DELAY_MS ? since + MOST_MS - Date.now() : delay))
  waiting.set(name, { timer: window.setTimeout(() => void save(), wait), since, save })
}

/** Saves everything now, and is done once it is on the disk. */
export async function flushPersist(): Promise<void> {
  for (const { timer, save } of [...waiting.values()]) {
    clearTimeout(timer)
    void save()
  }
  await Promise.all(running)
}

/** Notes that the disk already has this, because it came from there. */
export function alreadySaved(name: CollectionName, items: Item[], gone: string[]): void {
  const known = saved.get(name) ?? new Map<string, Item>()
  for (const item of items) known.set(item.id, item)
  for (const id of gone) known.delete(id)
  saved.set(name, known)
}
