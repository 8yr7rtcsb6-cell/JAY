import { create } from 'zustand'
import type { WorkReply } from '@shared/engineering'
import type { AuthState, Entered } from '@shared/security'
import { flushPersist } from '@/lib/persist'

interface AuthStore {
  /** Null until the first answer. */
  state: AuthState | null
  /** A recovery code to show once. It is nowhere else. */
  code: string | null
  /** What that code opens. */
  scope: Entered['scope']
  notice: string
  busy: boolean
  /** Until the link in an email was opened. */
  isWaiting: boolean
  load: () => Promise<void>
  register: (input: { email: string; password: string; remember: boolean; online: boolean }) => Promise<void>
  signIn: (input: { email: string; password: string; remember: boolean }) => Promise<void>
  recover: (input: { email: string; code: string; password: string; remember: boolean }) => Promise<void>
  forgot: (input: { email: string; remember: boolean }) => Promise<void>
  newPassword: (password: string) => Promise<void>
  bring: (old: string) => Promise<void>
  cancel: () => Promise<void>
  prove: (code: string) => Promise<void>
  signOut: () => Promise<void>
  forgetCode: () => void
  clear: () => void
}

/** Passwords and codes go through here to the main process, and are never kept in this store. */
export const useAuth = create<AuthStore>()((set, get) => {
  const ask = async <T>(work: () => Promise<WorkReply<T>>, done: (value: T) => Partial<AuthStore>): Promise<void> => {
    if (get().busy) return
    set({ busy: true, notice: '' })
    try {
      const reply = await work()
      set(reply.ok ? done(reply.value) : { notice: reply.message })
    } catch {
      set({ notice: 'That didn’t work. Restart JAY, then try again.' })
    } finally {
      set({ busy: false })
    }
  }
  const enter = (work: () => Promise<WorkReply<Entered>>): Promise<void> => ask(work, ({ state, code, scope, notice }) => ({ state, code, scope, notice }))
  return {
    state: null,
    code: null,
    scope: 'here',
    notice: '',
    busy: false,
    isWaiting: false,
    load: async () => set({ state: await window.jay.auth.state() }),
    register: (input) => enter(() => window.jay.auth.register(input)),
    signIn: (input) => enter(() => window.jay.auth.signIn(input)),
    recover: (input) => enter(() => window.jay.auth.recover(input)),
    // Not `busy`, or nobody could cancel it.
    forgot: async (input) => {
      if (get().busy || get().isWaiting) return
      set({ isWaiting: true, notice: '' })
      const reply = await window.jay.auth.forgot(input).catch(() => null)
      if (!get().isWaiting) return
      set({ isWaiting: false, ...(!reply ? { notice: 'That didn’t work. Restart JAY, then try again.' } : reply.ok ? { state: reply.value.state } : { notice: reply.message }) })
    },
    newPassword: (password) => enter(() => window.jay.auth.newPassword(password)),
    bring: (old) => enter(() => window.jay.auth.bring(old)),
    cancel: async () => {
      set({ isWaiting: false })
      await enter(window.jay.auth.cancel)
    },
    prove: (code) => ask(() => window.jay.auth.prove(code), (state) => ({ state })),
    signOut: async () => {
      await flushPersist()
      await window.jay.auth.signOut()
    },
    forgetCode: () => set({ code: null, notice: '' }),
    clear: () => set({ notice: '' })
  }
})
