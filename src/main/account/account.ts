import type { AccountState, LoginId } from '@shared/account'
import type { Credentials } from '@shared/cloudCopy'
import type { OnlineSession } from '@shared/online'
import { PLAN_SHORT, type Access, type Billing, type PlanChoice, type SoldPlan } from '@shared/plans'
import type { TeamAction, TeamState } from '@shared/team'
import type { ChoiceStore } from '../plan/choice'
import { CloudCopyError, type Arrival, type Remote } from '../sync/remote'
import { signInWithBrowser, signInWithMail, type BrowserLogin } from './browser'

export interface Account {
  state: () => Promise<AccountState>
  signIn: (credentials: Credentials) => Promise<AccountState>
  /** Opens the browser and waits until the user is back. */
  signInWith: (login: LoginId) => Promise<AccountState>
  /** Sends the email and waits until the link in it was opened on this computer. Then a new password is due. */
  forgot: (email: string) => Promise<AccountState>
  /** Without the old password only right after `forgot`. */
  setPassword: (change: { password: string; next: string }) => Promise<AccountState>
  /** Sends an email with a link. Opening it here shows that the address is theirs. */
  confirm: () => Promise<AccountState>
  /** Where this account is signed in. */
  sessions: () => Promise<OnlineSession[]>
  endSession: (id: string) => Promise<OnlineSession[]>
  cancel: () => void
  signOut: () => Promise<AccountState>
  /** Also on every other computer. */
  signOutEverywhere: () => Promise<AccountState>
  /** Takes over a sign-in from JAY's first page. Whoever comes from there has one password for both. */
  adopt: (session: string, known: Arrival['known']) => Promise<void>
  /** After opening JAY here: makes sure that the online sign-in still counts, and renews it with the same password if not. */
  renew: (credentials: { email: string; password: string; remember: boolean }) => Promise<void>
  /** When JAY closes: whoever didn't want to be remembered is signed out. */
  leave: () => Promise<void>
  /** Which of these are switched on. */
  logins: () => Promise<LoginId[]>
  choose: (choice: Pick<PlanChoice, 'plan' | 'billing'>) => Promise<AccountState>
  /** Opens Stripe's page and waits until the server heard of the payment. False when they gave up. */
  buy: (order: { plan: SoldPlan; billing: Billing }) => Promise<boolean>
  /** Opens Stripe's page for changing, cancelling and invoices. */
  manage: () => Promise<void>
  /** Looks at their team, or changes it. */
  team: (action: TeamAction) => Promise<TeamState>
}

interface Dependencies {
  remote: Remote
  choices: ChoiceStore
  openBrowser: (address: string) => Promise<unknown>
  /** Runs after every sign-in, before anything else can use the account. */
  onSignIn: (account: { email: string; confirmed: boolean; /** Not just the same sign-in renewed. */ isNew: boolean }) => Promise<unknown>
  /** Whether one password opens both this account here and the one online. */
  linked?: { get: () => boolean; set: (is: boolean) => Promise<void> }
  /** What JAY's administrator decided about this account. */
  rules?: () => Pick<Access, 'decided' | 'mayPick' | 'subscription' | 'selling'>
  /** How long to wait between two questions whether the payment arrived. */
  every?: number
  now: () => number
  port?: number
}

/** Stripe's page stays open for a day, but JAY doesn't ask for that long. What comes later arrives with the hourly question. */
const PAYING_MS = 30 * 60_000
/** Only Stripe's own pages are opened, whatever the server says. */
function payPage(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : null
  if (url?.protocol !== 'https:' || !['checkout.stripe.com', 'billing.stripe.com'].includes(url.hostname)) throw new CloudCopyError('The server named a page that isn’t Stripe’s, so JAY didn’t open it.')
  return url.href
}

export function createAccount({ remote, choices, openBrowser, onSignIn, rules = () => ({ decided: null, mayPick: true, subscription: null, selling: null }), every = 4000, linked = { get: () => false, set: async () => undefined }, now, port }: Dependencies): Account {
  let waiting: AbortController | null = null
  let mustSetPassword = false

  const state = async (): Promise<AccountState> => {
    const account = await remote.account()
    const choice = choices.get()
    // There is nothing to choose for someone whose plan was decided.
    const mustChoose = account !== null && choice?.account !== account.id && rules().mayPick && rules().subscription === null
    return { email: account?.email ?? null, choice, mustChoose, mustSetPassword, confirmed: account?.confirmed ?? false, linked: account !== null && linked.get(), recovery: null }
  }

  /** Someone who picked a plan on another computer isn't asked again. */
  const arrive = async ({ known, recovery }: Arrival): Promise<AccountState> => {
    const account = await remote.account()
    await onSignIn({ email: account?.email ?? '', confirmed: account?.confirmed ?? false, isNew: account === null || choices.get()?.account !== account.id })
    if (known && account) await choices.set({ ...known, account: account.id })
    return { ...(await state()), recovery }
  }
  /** Only the last one waits. */
  const alone = async <T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    waiting?.abort()
    const control = new AbortController()
    waiting = control
    try {
      return await run(control.signal)
    } finally {
      if (waiting === control) waiting = null
    }
  }
  const byMail = (email: string, signal: AbortSignal): Promise<BrowserLogin> => signInWithMail({ email, remote, signal, ...(port ? { port } : {}) })

  return {
    state,
    signIn: async (credentials) => arrive(await remote.signIn(credentials)),
    signInWith: (login) =>
      alone(async (signal) => {
        if (!(await remote.logins()).includes(login)) throw new CloudCopyError('This way of signing in isn’t switched on for JAY yet.')
        const { code, verifier } = await signInWithBrowser({ address: (back, challenge) => remote.loginAddress(login, back, challenge), open: openBrowser, signal, ...(port ? { port } : {}) })
        return arrive(await remote.exchange(code, verifier, { forgot: false, remember: true }))
      }),
    forgot: (email) =>
      alone(async (signal) => {
        const { code, verifier } = await byMail(email, signal)
        const arrival = await remote.exchange(code, verifier, { forgot: true, remember: true })
        mustSetPassword = true
        return arrive(arrival)
      }),
    confirm: () =>
      alone(async (signal) => {
        const account = await remote.account()
        if (!account) throw new CloudCopyError('Sign in first.')
        const { code, verifier } = await byMail(account.email, signal)
        return arrive({ ...(await remote.exchange(code, verifier, { forgot: false, remember: account.remember })), known: null })
      }),
    async setPassword(change) {
      await remote.setPassword(change)
      mustSetPassword = false
      return state()
    },
    sessions: () => remote.sessions(),
    async endSession(id) {
      await remote.endSession(id)
      return remote.sessions()
    },
    async adopt(session, known) {
      await remote.take(session)
      await linked.set(true)
      await arrive({ known, recovery: null })
    },
    async renew({ email, password, remember }) {
      if (!linked.get()) return
      try {
        // Asking is enough: a sign-in that ended is taken away by that.
        if (await remote.account()) await remote.access()
      } catch (error) {
        if (!(error instanceof CloudCopyError) || error.code !== 'session') return
      }
      if (!(await remote.account())) await arrive(await remote.signIn({ email, password, create: false, remember }))
    },
    async leave() {
      if ((await remote.account().catch(() => null))?.remember === false) await remote.signOut()
    },
    cancel: () => waiting?.abort(),
    async signOutEverywhere() {
      await remote.signOutEverywhere()
      mustSetPassword = false
      await linked.set(false)
      await choices.leave(now())
      return state()
    },
    async signOut() {
      mustSetPassword = false
      await linked.set(false)
      await remote.signOut()
      return state()
    },
    logins: () => remote.logins(),
    async choose({ plan, billing }) {
      const account = await remote.account()
      if (plan !== 'community') {
        if (!account) throw new CloudCopyError(`Sign in first. JAY ${PLAN_SHORT[plan]} belongs to an account.`)
        // Once plans cost money, only a payment opens them. A click never does.
        if (!rules().mayPick) throw new CloudCopyError(rules().selling === 'live' ? `JAY ${PLAN_SHORT[plan]} has to be bought.` : `JAY ${PLAN_SHORT[plan]} costs money, and JAY’s owner hasn’t started taking payments yet.`)
      }
      const choice = { plan, billing, at: now() }
      if (account) await remote.saveChoice(choice)
      await choices.set({ ...choice, account: account?.id ?? null })
      return state()
    },
    buy: (order) =>
      alone(async (signal) => {
        await openBrowser(payPage(await remote.buy(order)))
        const until = now() + PAYING_MS
        while (now() < until) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(done, every)
            function done(): void {
              clearTimeout(timer)
              signal.removeEventListener('abort', done)
              resolve()
            }
            signal.addEventListener('abort', done)
          })
          if (signal.aborted) return false
          // A moment without internet is no reason to stop waiting.
          if (await remote.hasPaid().catch(() => false)) return true
        }
        return false
      }),
    async manage() {
      await openBrowser(payPage(await remote.manage()))
    },
    team: (action) => remote.team(action)
  }
}
