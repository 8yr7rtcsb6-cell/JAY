import { create } from 'zustand'
import type { WorkReply } from '@shared/engineering'
import { AT_WORK, type InvestigateRequest, type Problem, type Repair, type UltronEvent, type UltronState } from '@shared/ultron'
import { useChat } from './chat'
import { useFiling } from './filing'

export type UltronTab = 'health' | 'problems' | 'repairs'
/** Where reports go when the user doesn't pick a folder. */
export const REPORT_FOLDER = 'JAY repairs'

interface UltronStore {
  state: UltronState | null
  /** What the model writes right now. */
  text: string
  tab: UltronTab
  /** The problem that is open. */
  problem: string | null
  /** The repair that is open. */
  repair: string | null
  notice: string | null
  /** Something good that just happened, such as a saved report. */
  said: string | null
  refresh: () => Promise<void>
  receive: (event: UltronEvent) => void
  show: (view: Partial<Pick<UltronStore, 'tab' | 'problem' | 'repair'>>) => void
  investigate: (request: InvestigateRequest) => Promise<void>
  stop: () => void
  /** For the calls that ask in a system dialog. */
  act: (what: 'test' | 'install' | 'undo' | 'decline', id: string) => Promise<void>
  restore: () => Promise<void>
  restart: () => Promise<void>
  mark: (id: string, state: Problem['state']) => Promise<void>
  forget: () => Promise<void>
  save: (id: string) => Promise<void>
  /** Files the report with the user's projects. Null uses JAY's own folder. */
  file: (id: string, folder: string | null) => Promise<void>
}

export const useUltron = create<UltronStore>()((set, get) => {
  const settle = async <T>(work: Promise<WorkReply<T>>, then: (value: T) => void = () => undefined): Promise<void> => {
    set({ notice: null, said: null })
    const reply = await work.catch(() => ({ ok: false as const, message: 'That didn’t work. Try again.' }))
    if (reply.ok) then(reply.value)
    else set({ notice: reply.message })
  }

  return {
    state: null,
    text: '',
    tab: 'health',
    problem: null,
    repair: null,
    notice: null,
    said: null,

    refresh: async () => {
      const reply = await window.jay.ultron.state()
      if (reply.ok) set({ state: reply.value })
    },
    receive: (event) => {
      if (event.type === 'text') return set({ text: event.text })
      if (event.type === 'state') return set({ state: event.state })
      const { state } = get()
      if (!state) return
      const { repair } = event
      const isNew = !state.repairs.some(({ id }) => id === repair.id)
      set({ state: { ...state, repairs: isNew ? [repair, ...state.repairs] : state.repairs.map((entry) => (entry.id === repair.id ? repair : entry)) } })
    },
    show: (view) => set({ ...view, notice: null, said: null }),
    investigate: (request) => settle(window.jay.ultron.investigate(request), (repair) => set({ tab: 'repairs', repair, text: '' })),
    stop: () => void window.jay.ultron.stop(),
    act: (what, id) => settle<unknown>(window.jay.ultron[what](id)),
    restore: () => settle(window.jay.ultron.restore()),
    restart: () => settle(window.jay.ultron.restart()),
    mark: (id, state) => settle(window.jay.ultron.mark(id, state)),
    forget: () => settle(window.jay.ultron.forget()),
    save: (id) => settle(window.jay.ultron.save(id), (yes) => { if (yes) set({ said: 'The report is saved.' }) }),
    file: async (id, picked) => {
      let filed: { name: string; text: string } | null = null
      await settle(window.jay.ultron.report(id), (report) => { filed = report })
      if (!filed) return
      const { name, text } = filed as { name: string; text: string }
      const filing = useFiling.getState()
      const folder = picked ?? filing.folders.find((entry) => entry.name === REPORT_FOLDER)?.id ?? filing.addFolder(REPORT_FOLDER)
      const conversation = useChat.getState().add(/^# (.+)/.exec(text)?.[1] ?? name, [
        { id: crypto.randomUUID(), role: 'user', content: 'What did ULTRON find out about this?' },
        { id: crypto.randomUUID(), role: 'assistant', content: text, source: 'skill', label: 'ULTRON' }
      ])
      await filing.fileNew({ kind: 'conversations', id: conversation }, folder)
      set({ said: `It is under Projects now, in ${useFiling.getState().folders.find((entry) => entry.id === folder)?.name ?? REPORT_FOLDER}. Open it there to talk about it with JAY.` })
    }
  }
})

export const atWork = (repairs: Repair[]): Repair | undefined => repairs.find(({ state }) => AT_WORK.includes(state))
export const openProblems = (problems: Problem[]): Problem[] => problems.filter(({ state }) => state === 'open')
