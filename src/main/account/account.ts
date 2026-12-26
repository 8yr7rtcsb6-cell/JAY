import type { AccountState, LoginId } from '@shared/account'
import type { Credentials } from '@shared/cloudCopy'
import type { PlanChoice } from '@shared/plans'
import type { ChoiceStore } from '../plan/choice'
import { CloudCopyError, type Remote } from '../sync/remote'
import { signInWithBrowser } from './browser'

/** An email takes longer than a click. */
const EMAIL_PATIENCE_MS = 15 * 60_000

export interface Account {
  state: () => Promise<AccountState>
  signIn: (credentials: Credentials) => Promise<AccountState>
  /** Opens the browser and waits until the user is back. */
  signInWith: (login: LoginId) => Promise<AccountState>
  /** Sends the email and waits until the link in it was opened on this computer. Then a new password is due. */
  forgot: (email: string) => Promise<AccountState>
  setPassword: (password: string) => Promise<AccountState>
  cancel: () => void
  signOut: () => Promise<AccountState>
  /** Also on every other computer. */
  signOutEverywhere: () => Promise<AccountState>
  /** Which of these the Supabase project has switched on. */
  logins: () => Promise<LoginId[]>
  choose: (choice: Pick<PlanChoice, 'plan' | 'billing'>) => Promise<AccountState>
}

interface Dependencies {
  remote: Remote
  choices: ChoiceStore
  openBrowser: (address: string) => Promise<unknown>
  /** Runs after every sign-in, before anything else can use the account. */
  onSignIn: (email: string) => Promise<unknown>
  charging: boolean
  now: () => number
  port?: number
}

export function createAccount({ remote, choices, openBrowser, onSignIn, charging, now, port }: Dependencies): Account {
  let waiting: AbortController | null = null
  let mustSetPassword = false

  const state = async (): Promise<AccountState> => {
    const account = await remote.account()
    const choice = choices.get()
    return { email: account?.email ?? null, choice, mustChoose: account !== null && choice?.account !== account.id, mustSetPassword }
  }

  /** Someone who picked a plan on another computer isn't asked again. */
  const arrive = async (known: Pick<PlanChoice, 'plan' | 'billing' | 'at'> | null): Promise<AccountState> => {
    const account = await remote.account()
    await onSignIn(account?.email ?? '')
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
    async forgot(email) {
      waiting?.abort()
      const control = new AbortController()
      waiting = control
      try {
        let ask = { back: '', challenge: '' }
        const { code, verifier } = await signInWithBrowser({
          address: (back, challenge) => {
            ask = { back, challenge }
            return ''
          },
          open: () => remote.sendReset(email, ask.back, ask.challenge),
          signal: control.signal, patience: EMAIL_PATIENCE_MS, ...(port ? { port } : {})
        })
        const known = await remote.exchange(code, verifier)
        mustSetPassword = true
        return await arrive(known)
      } finally {
        if (waiting === control) waiting = null
      }
    },
    async setPassword(password) {
      await remote.setPassword(password)
      mustSetPassword = false
      return state()
    },
    cancel: () => waiting?.abort(),
    async signOutEverywhere() {
      await remote.signOutEverywhere()
      mustSetPassword = false
      await choices.leave(now())
      return state()
    },
    async signOut() {
      mustSetPassword = false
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
