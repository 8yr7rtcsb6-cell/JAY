import { create } from 'zustand'
import type { WorkReply } from '@shared/engineering'
import type { AuthState } from '@shared/security'
import { flushPersist } from '@/lib/persist'

interface AuthStore {
  /** Null until the first answer. */
  state: AuthState | null
  /** A recovery code to show once. It is nowhere else. */
  code: string | null
  notice: string
  busy: boolean
  load: () => Promise<void>
  register: (email: string, password: string) => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  recover: (email: string, code: string, password: string) => Promise<void>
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
  return {
    state: null,
    code: null,
    notice: '',
    busy: false,
    load: async () => set({ state: await window.jay.auth.state() }),
    register: (email, password) => ask(() => window.jay.auth.register({ email, password }), ({ state, code }) => ({ state, code })),
    signIn: (email, password) => ask(() => window.jay.auth.signIn({ email, password }), (state) => ({ state })),
    recover: (email, code, password) => ask(() => window.jay.auth.recover({ email, code, password }), (value) => ({ state: value.state, code: value.code })),
    prove: (code) => ask(() => window.jay.auth.prove(code), (state) => ({ state })),
    signOut: async () => {
      await flushPersist()
      await window.jay.auth.signOut()
    },
    forgetCode: () => set({ code: null }),
    clear: () => set({ notice: '' })
  }
})
