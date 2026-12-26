import { create } from 'zustand'
import type { WorkReply } from '@shared/engineering'
import type { ForgeData, ForgeJob, Machine, MachineStatus, ToolPath } from '@shared/forge'

export type ForgeTab = 'machines' | 'prepare' | 'export'

interface ForgeState {
  /** Null until Forge is opened for the first time. */
  data: ForgeData | null
  statuses: MachineStatus[]
  /** When the statuses arrived, to show progress between two of them. */
  seenAt: number
  tab: ForgeTab
  /** The machine and the file that are open. */
  machine: string | null
  job: string | null
  /** What JAY is doing right now, in words. */
  busy: string | null
  notice: { text: string; good: boolean } | null
  /** The path of the file on screen. */
  path: { job: string; path: ToolPath } | null
  show: (place: Partial<Pick<ForgeState, 'tab' | 'machine' | 'job' | 'notice'>>) => void
  /** Asks the main process for something and keeps the answer. False means it didn't work, and the notice says why. */
  run: (busy: string, question: Promise<WorkReply<ForgeData>>, done?: string) => Promise<boolean>
  /** The same for a question with another kind of answer. */
  ask: <T>(busy: string, question: Promise<WorkReply<T>>) => Promise<T | null>
  watch: () => Promise<void>
  loadPath: (job: string) => Promise<void>
}

export const useForge = create<ForgeState>()((set, get) => ({
  data: null,
  statuses: [],
  seenAt: 0,
  tab: 'machines',
  machine: null,
  job: null,
  busy: null,
  notice: null,
  path: null,
  show: (place) => set({ notice: null, ...place }),
  async ask(busy, question) {
    set({ busy, notice: null })
    try {
      const reply = await question
      if (reply.ok) return reply.value
      set({ notice: { text: reply.message, good: false } })
      return null
    } catch (error) {
      console.error('Forge failed', error)
      set({ notice: { text: 'That didn’t work. Try again.', good: false } })
      return null
    } finally {
      set({ busy: null })
    }
  },
  async run(busy, question, done) {
    const data = await get().ask(busy, question)
    if (!data) return false
    set({ data, notice: done ? { text: done, good: true } : null })
    void get().watch()
    return true
  },
  async watch() {
    if (!get().data) {
      const reply = await window.jay.forge.data()
      if (reply.ok) set({ data: reply.value })
    }
    const reply = await window.jay.forge.statuses()
    if (reply.ok) set({ statuses: reply.value, seenAt: performance.now() })
  },
  async loadPath(job) {
    if (get().path?.job === job) return
    const reply = await window.jay.forge.path(job)
    // Another file may have been opened in the meantime.
    if (reply.ok) set({ path: { job, path: reply.value } })
    else set({ notice: { text: reply.message, good: false } })
  }
}))

export const machineOf = ({ data }: Pick<ForgeState, 'data'>, id: string | null): Machine | undefined => data?.machines.find((machine) => machine.id === id)
export const jobOf = ({ data }: Pick<ForgeState, 'data'>, id: string | null): ForgeJob | undefined => data?.jobs.find((job) => job.id === id)
