import { create } from 'zustand'
import type { AccountState, LoginId } from '@shared/account'
import type { Credentials } from '@shared/cloudCopy'
import type { WorkReply } from '@shared/engineering'
import type { Billing, PlanChoice, SoldPlan } from '@shared/plans'
import { useAdmin } from './admin'
import { useCloudCopy } from './cloudCopy'
import { useSystem } from './system'

interface AccountStore {
  /** Null until the main process was asked. */
  state: AccountState | null
  /** Null until the server was asked, or when it didn't answer. */
  logins: LoginId[] | null
  busy: 'email' | 'forgot' | 'confirm' | 'password' | 'plan' | 'buy' | 'manage' | 'sign-out' | LoginId | null
  notice: string | null
  load: () => Promise<void>
  loadLogins: () => Promise<void>
  signIn: (credentials: Credentials) => Promise<boolean>
  signInWith: (login: LoginId) => Promise<void>
  /** Waits until the link in the email was opened. */
  forgot: (email: string) => Promise<void>
  setPassword: (change: { password: string; next: string }) => Promise<boolean>
  /** Shows that the address is theirs, with a link in an email. */
  confirm: () => Promise<void>
  /** The recovery code was saved. */
  forgetCode: () => void
  signOutEverywhere: () => Promise<void>
  cancel: () => void
  signOut: () => Promise<void>
  choose: (choice: Pick<PlanChoice, 'plan' | 'billing'>) => Promise<void>
  /** Waits until the payment arrived. */
  buy: (order: { plan: SoldPlan; billing: Billing }) => Promise<void>
  manage: () => Promise<void>
}

export const useAccount = create<AccountStore>()((set, get) => {
  /** Everything here can change what the user may do, and whether there is a cloud copy to show. */
  const ask = async (busy: AccountStore['busy'], question: () => Promise<WorkReply<AccountState>>): Promise<boolean> => {
    if (get().busy) return false
    set({ busy, notice: null })
    try {
      const reply = await question()
      if (!reply.ok) {
        set({ notice: reply.message })
        return false
      }
      set({ state: reply.value })
      await Promise.all([useAdmin.getState().load(), useSystem.getState().loadSettings(), useCloudCopy.getState().load()])
      return true
    } catch (error) {
      console.error('The account didn’t answer', error)
      set({ notice: 'That didn’t work. Try again in a moment.' })
      return false
    } finally {
      set({ busy: null })
    }
  }
  /** Stripe's page is somewhere else, so JAY can only ask again. */
  const visit = async (busy: 'buy' | 'manage', question: () => Promise<WorkReply<unknown>>): Promise<void> => {
    if (get().busy) return
    set({ busy, notice: null })
    try {
      const reply = await question()
      if (!reply.ok) set({ notice: reply.message })
      await useAdmin.getState().refresh()
    } catch (error) {
      console.error('Stripe’s page couldn’t be opened', error)
      set({ notice: 'That didn’t work. Try again in a moment.' })
    } finally {
      set({ busy: null })
    }
  }
  return {
    state: null,
    logins: null,
    busy: null,
    notice: null,
    load: async () => {
      const reply = await window.jay.account.state()
      set(reply.ok ? { state: reply.value } : { notice: reply.message })
    },
    loadLogins: async () => {
      const reply = await window.jay.account.logins()
      set({ logins: reply.ok ? reply.value : null })
    },
    signIn: (credentials) => ask('email', () => window.jay.account.signIn(credentials)),
    signInWith: async (login) => void (await ask(login, () => window.jay.account.signInWith(login))),
    forgot: async (email) => void (await ask('forgot', () => window.jay.account.forgot(email))),
    setPassword: (change) => ask('password', () => window.jay.account.setPassword(change)),
    confirm: async () => void (await ask('confirm', window.jay.account.confirm)),
    forgetCode: () => set(({ state }) => ({ state: state && { ...state, recovery: null } })),
    signOutEverywhere: async () => void (await ask('sign-out', window.jay.account.signOutEverywhere)),
    cancel: () => void window.jay.account.cancel(),
    signOut: async () => void (await ask('sign-out', window.jay.account.signOut)),
    choose: async (choice) => void (await ask('plan', () => window.jay.account.choose(choice))),
    buy: (order) => visit('buy', () => window.jay.account.buy(order)),
    manage: () => visit('manage', window.jay.account.manage)
  }
})
