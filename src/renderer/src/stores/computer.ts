import { create } from 'zustand'
import type { ComputerChange, ComputerReply, ComputerState, FileAction, ScreenPicture, Task } from '@shared/computer'
import { usePictures } from './pictures'

/** Cards of earlier requests stay usable, but not forever. */
const KEEP = 60

interface ComputerStore {
  state: ComputerState | null
  /** What was asked for since JAY started. The main process keeps what a task really does. */
  tasks: Task[]
  /** Whether the choice of screens is open. */
  picking: boolean
  /** Said beside the message box, for example when a window is gone. */
  problem: string | null
  hydrate: (state: ComputerState) => void
  keep: (task: Task) => void
  drop: (id: string) => void
  /** Returns what went wrong, or null. */
  change: (change: ComputerChange) => Promise<string | null>
  act: (ref: string, action: FileAction) => Promise<string | null>
  pickDocuments: () => Promise<void>
  openPicker: (picking: boolean) => void
  /** One picture of a screen or window, which waits beside the message box. */
  look: (id: string) => Promise<void>
  share: (id: string | null) => Promise<void>
  /** False when there should be a picture and there is none. */
  glance: () => Promise<boolean>
  sharing: () => boolean
}

const problemOf = async (work: Promise<ComputerReply<unknown>>): Promise<string | null> => {
  const reply = await work
  return reply.ok ? null : reply.message
}
const attach = ({ data, width, height }: ScreenPicture): void => usePictures.getState().attach({ id: crypto.randomUUID(), data, width, height })

export const useComputer = create<ComputerStore>()((set, get) => ({
  state: null,
  tasks: [],
  picking: false,
  problem: null,

  hydrate: (state) => set({ state }),
  keep: (task) => set({ tasks: [...get().tasks.filter(({ id }) => id !== task.id), task].slice(-KEEP) }),
  drop: (id) => set({ tasks: get().tasks.filter((task) => task.id !== id) }),
  change: (change) => problemOf(window.jay.computer.change(change)),
  act: (ref, action) => problemOf(window.jay.computer.act(ref, action)),
  pickDocuments: async () => {
    const reply = await window.jay.computer.pickDocuments()
    set({ problem: reply.ok ? null : reply.message })
    if (reply.ok) usePictures.getState().addDocuments(reply.value)
  },
  openPicker: (picking) => set({ picking, problem: null }),
  look: async (id) => {
    const reply = await window.jay.computer.look(id)
    if (!reply.ok) return set({ problem: reply.message })
    attach(reply.value)
    set({ picking: false, problem: null })
  },
  share: async (id) => {
    const problem = await problemOf(window.jay.computer.share(id))
    set({ problem, ...(problem ? {} : { picking: false }) })
  },
  glance: async () => {
    const reply = await window.jay.computer.glance()
    if (!reply.ok) {
      set({ problem: `${reply.message.replace(/ (Try again|Pick another one)\.$/, '')} JAY stopped looking. Send your message again to go on without a picture.` })
      return false
    }
    set({ problem: null })
    if (reply.value) attach(reply.value)
    return true
  },
  sharing: () => (get().state?.sharing?.until ?? 0) > Date.now()
}))

export const hasTask = (id: string): Task | undefined => useComputer.getState().tasks.find((task) => task.id === id)
