import { create } from 'zustand'
import type { CloudCopyResult, CloudCopyState } from '@shared/cloudCopy'
import type { WorkReply } from '@shared/engineering'
import type { CollectionName, Library } from '@shared/types'
import { alreadySaved, flushPersist } from '@/lib/persist'
import { useAccount } from './account'
import { useCad } from './cad'
import { useChat } from './chat'
import { useCouncil } from './council'
import { useFiling } from './filing'
import { useMemory } from './memory'
import { usePlan } from './plan'
import { useProjects } from './projects'
import { useSystem } from './system'
import { useUi } from './ui'

/** Long enough that typing and dragging don't send every step. */
const AFTER_CHANGE_MS = 10_000
const EVERY_MS = 5 * 60_000
const FIRST_MS = 3000

interface CloudCopyStore {
  /** Null until the main process was asked. */
  state: CloudCopyState | null
  busy: 'sync' | 'erase' | null
  notice: { text: string; good: boolean } | null
  load: () => Promise<void>
  /** `quiet` says nothing when all is well. */
  sync: (quiet?: boolean) => Promise<void>
  erase: () => Promise<void>
}

const listOf = (kind: CollectionName): Library[CollectionName] => {
  if (kind === 'projects') return useProjects.getState().projects
  if (kind === 'designs') return useCad.getState().designs
  if (kind === 'conversations') return useChat.getState().conversations
  if (kind === 'councils') return useCouncil.getState().councils
  return useMemory.getState().memories
}

type Item = Library[CollectionName][number]
const timeOf = (item: Item): number => ('updatedAt' in item ? item.updatedAt : item.createdAt)

/** Shows what other computers changed. `before` is what was here when the sync began. */
function takeOver({ put, remove, folders, filing }: CloudCopyResult, before: Record<CollectionName, Item[]>): void {
  for (const kind of Object.keys(before) as CollectionName[]) {
    const now: Item[] = listOf(kind)
    // Something the user changed in the meantime stays as it is on screen, and is saved from there.
    const isUntouched = (id: string): boolean => now.find((item) => item.id === id) === before[kind].find((item) => item.id === id)
    const items = ((put[kind] ?? []) as Item[]).filter(({ id }) => isUntouched(id))
    const gone = remove.filter((ref) => ref.kind === kind && isUntouched(ref.id)).map(({ id }) => id)
    if (items.length + gone.length === 0) continue
    alreadySaved(kind, items, gone)
    const fresh = new Map(items.map((item) => [item.id, item]))
    const next = [...items, ...now.filter(({ id }) => !fresh.has(id) && !gone.includes(id))].sort((a, b) => timeOf(b) - timeOf(a))
    if (kind === 'projects') {
      const { currentId } = useProjects.getState()
      useProjects.setState({ projects: next as Library['projects'] })
      if (fresh.has(currentId)) useProjects.getState().open(currentId)
      const [first] = next
      if (gone.includes(currentId)) first ? useProjects.getState().open(first.id) : useProjects.getState().create()
    } else if (kind === 'designs') {
      const { currentId } = useCad.getState()
      useCad.setState({ designs: next as Library['designs'] })
      if (currentId && (fresh.has(currentId) || gone.includes(currentId))) useCad.getState().open(gone.includes(currentId) ? null : currentId)
    } else if (kind === 'conversations') {
      const { conversationId } = useChat.getState()
      const open = fresh.get(conversationId)
      useChat.setState({ conversations: next as Library['conversations'], ...(open && 'messages' in open ? { messages: open.messages } : {}) })
      if (gone.includes(conversationId)) useChat.getState().startNew()
    } else if (kind === 'councils') {
      const { current } = useCouncil.getState()
      const open = current && fresh.get(current.id)
      useCouncil.setState({ councils: next as Library['councils'], ...(open && 'question' in open ? { current: open } : {}), ...(current && gone.includes(current.id) ? { current: null } : {}) })
    } else useMemory.setState({ memories: next as Library['memories'] })
  }
  useFiling.setState({ folders, filing })
}

const count = (number: number, one: string, many: string): string => `${number} ${number === 1 ? one : many}`

function describe({ sent, put, remove, doubled, tooLarge, tooNew }: CloudCopyResult): string {
  const got = Object.values(put).reduce((sum, items) => sum + items.length, 0) + remove.length
  return [
    sent + got === 0 ? 'Everything was up to date.' : `Sent ${count(sent, 'change', 'changes')}, got ${got}.`,
    doubled > 0 && `${count(doubled, 'thing was', 'things were')} changed on two computers, so you have both now.`,
    tooLarge > 0 && `${count(tooLarge, 'thing is', 'things are')} too large and only on this computer.`,
    tooNew > 0 && `${count(tooNew, 'thing comes', 'things come')} from a newer JAY. Update this one to get ${tooNew === 1 ? 'it' : 'them'}.`
  ].filter(Boolean).join(' ')
}

/** Nothing may be exchanged under a reply that is still being written. */
const isWriting = (): boolean => useChat.getState().activeId !== null || useCouncil.getState().running

export const useCloudCopy = create<CloudCopyStore>()((set, get) => {
  /** Runs a question and turns a refusal into a notice. */
  const ask = async <T>(busy: CloudCopyStore['busy'], question: () => Promise<WorkReply<T>>): Promise<T | null> => {
    if (get().busy) return null
    set({ busy, notice: null })
    try {
      const reply = await question()
      if (reply.ok) return reply.value
      set({ notice: { text: reply.message, good: false } })
    } catch (error) {
      console.error('The cloud copy failed', error)
      set({ notice: { text: 'That didn’t work. Your library on this computer is as it was.', good: false } })
    } finally {
      set({ busy: null })
    }
    return null
  }
  const reload = async (): Promise<void> => {
    const reply = await window.jay.cloudCopy.state()
    set(reply.ok ? { state: reply.value } : { notice: { text: reply.message, good: false } })
  }
  return {
    state: null,
    busy: null,
    notice: null,
    load: reload,
    async sync(quiet = false) {
      if (isWriting()) return void (quiet || set({ notice: { text: 'JAY is still answering. Try again when it’s done.', good: false } }))
      await flushPersist()
      const before: Record<CollectionName, Item[]> = { conversations: listOf('conversations'), memories: listOf('memories'), projects: listOf('projects'), councils: listOf('councils'), designs: listOf('designs') }
      const result = await ask('sync', window.jay.cloudCopy.sync)
      if (!result) return void (await reload().catch(() => undefined))
      takeOver(result, before)
      const isPlain = result.doubled + result.tooLarge + result.tooNew === 0
      set({ state: result.state, notice: quiet && isPlain ? null : { text: describe(result), good: isPlain } })
    },
    async erase() {
      const done = await ask('erase', window.jay.cloudCopy.erase)
      if (done) set({ notice: { text: 'Your cloud copy is deleted, and you are signed out.', good: true } })
      await Promise.all([reload(), useAccount.getState().load(), usePlan.getState().load()])
    }
  }
})

/** Keeps the copy up to date by itself: after changes, now and then, and at the start. */
export function watchCloudCopy(): () => void {
  let timer = 0
  const sync = (): void => {
    const { settings } = useSystem.getState()
    if (settings.localOnly || !settings.cloudCopy.auto || (useCloudCopy.getState().state?.account ?? null) === null) return
    if (isWriting() || useCloudCopy.getState().busy) return later()
    void useCloudCopy.getState().sync(true)
  }
  const later = (): void => {
    clearTimeout(timer)
    timer = window.setTimeout(sync, AFTER_CHANGE_MS)
  }
  const first = window.setTimeout(() => void useCloudCopy.getState().load().then(sync, () => undefined), FIRST_MS)
  const regular = window.setInterval(sync, EVERY_MS)
  const off = [useUi.subscribe((now, before) => now.savedAt !== before.savedAt && later()), useFiling.subscribe((now, before) => now.filing !== before.filing && later())]
  return () => {
    clearTimeout(timer)
    clearTimeout(first)
    clearInterval(regular)
    off.forEach((stop) => stop())
  }
}
