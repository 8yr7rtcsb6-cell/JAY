import type { AccountState, LoginId } from '@shared/account'
import type { Credentials } from '@shared/cloudCopy'
import type { PlanChoice } from '@shared/plans'
import type { ChoiceStore } from '../plan/choice'
import { CloudCopyError, type Remote } from '../sync/remote'
import { signInWithBrowser } from './browser'

export interface Account {
  state: () => Promise<AccountState>
  signIn: (credentials: Credentials) => Promise<AccountState>
  /** Opens the browser and waits until the user is back. */
  signInWith: (login: LoginId) => Promise<AccountState>
  cancel: () => void
  signOut: () => Promise<AccountState>
  /** Which of these the Supabase project has switched on. */
  logins: () => Promise<LoginId[]>
  choose: (choice: Pick<PlanChoice, 'plan' | 'billing'>) => Promise<AccountState>
}

interface Dependencies {
  remote: Remote
  choices: ChoiceStore
  openBrowser: (address: string) => Promise<unknown>
  /** Runs after every sign-in, before anything else can use the account. */
  onSignIn: () => Promise<unknown>
  charging: boolean
  now: () => number
  port?: number
}

export function createAccount({ remote, choices, openBrowser, onSignIn, charging, now, port }: Dependencies): Account {
  let waiting: AbortController | null = null

  const state = async (): Promise<AccountState> => {
    const account = await remote.account()
    const choice = choices.get()
    return { email: account?.email ?? null, remembers: await remote.remembers(), choice, mustChoose: account !== null && choice?.account !== account.id }
  }

  /** Someone who picked a plan on another computer isn't asked again. */
  const arrive = async (known: Pick<PlanChoice, 'plan' | 'billing' | 'at'> | null): Promise<AccountState> => {
    await onSignIn()
    const account = await remote.account()
    if (known && account) await choices.set({ ...known, account: account.id })
    return state()
  }

  return {
    state,
    signIn: async (credentials) => arrive(await remote.signIn(credentials)),
    async signInWith(login) {
      waiting?.abort()
      const control = new AbortController()
      waiting = control
      try {
        if (!(await remote.logins()).includes(login)) throw new CloudCopyError('This way of signing in isn’t switched on for JAY yet.')
        const { code, verifier } = await signInWithBrowser({ address: (back, challenge) => remote.loginAddress(login, back, challenge), open: openBrowser, signal: control.signal, ...(port ? { port } : {}) })
        return await arrive(await remote.exchange(code, verifier))
      } finally {
        if (waiting === control) waiting = null
      }
    },
    cancel: () => waiting?.abort(),
    async signOut() {
      await remote.signOut()
      return state()
    },
    logins: () => remote.logins(),
    async choose({ plan, billing }) {
      const account = await remote.account()
      if (plan === 'professional') {
        if (!account) throw new CloudCopyError('Sign in first. JAY Professional belongs to an account.')
        // Once plans cost money, only a payment opens Professional. A click never does.
        if (charging) throw new CloudCopyError('JAY Professional can’t be bought yet.')
      }
      const choice = { plan, billing, at: now() }
      if (account) await remote.saveChoice(choice)
      await choices.set({ ...choice, account: account?.id ?? null })
      return state()
    }
  }
}
