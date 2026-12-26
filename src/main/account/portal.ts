import { cleanEmail, isEmail, passwordProblem, type AuthState, type Door, type Entered } from '@shared/security'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'
import { AuthError, type Auth } from '../security/auth'
import { newRecoveryCode, readRecoveryCode } from '../security/keys'
import { CloudCopyError, type Arrival, type Remote } from '../sync/remote'
import type { Account } from './account'
import { signInWithMail } from './browser'

/** How long a half-finished sign-in waits. */
const PENDING_MS = 15 * 60_000

/**
 * JAY's first page. It brings together two things that stay separate: the account on this computer, which locks the
 * work with a key of its own and needs no internet, and the online account, which is the same on every computer. One
 * password opens both. Nobody's work travels with it.
 */
export interface Portal {
  state: () => Promise<AuthState>
  signIn: (input: { email: string; password: string; remember: boolean }) => Promise<Entered>
  /** `online: false` makes an account that exists on this computer only. */
  register: (input: { email: string; password: string; remember: boolean; online: boolean }) => Promise<Entered>
  recover: (input: { email: string; code: string; password: string; remember: boolean }) => Promise<Entered>
  /** Waits until the link in the email was opened on this computer. Then `setPassword` is next. */
  forgot: (input: { email: string; remember: boolean }) => Promise<Entered>
  setPassword: (password: string) => Promise<Entered>
  /** The password changed on another computer. This one's old password, or its recovery code, opens the work here. */
  bring: (old: string) => Promise<Entered>
  cancel: () => Promise<Entered>
  /** Both at once, for whoever has one password for both. The text says when online it stayed the old one. */
  changePassword: (input: { password: string; next: string }) => Promise<{ state: AuthState; notice: string }>
  /** The account that is open says whether one password is meant for both, and whether JAY may go online for it. */
  link: (email: string, change: { linked?: boolean; quiet?: boolean }) => Promise<void>
  isLinked: (email: string) => boolean
}

interface Dependencies {
  auth: Auth
  /** With a pocket for a vault, because no account is open yet. */
  remote: Remote
  file: JsonFile
  /** The online side of the account that was just opened. */
  opened: () => Account | null
  now: () => number
  port?: number
}

interface Pending {
  email: string
  password: string | null
  remember: boolean
  known: Arrival['known']
  /** Counts online already, so it has to count here too. */
  code: string | null
  until: number
}

export async function createPortal({ auth, remote, file, opened, now, port }: Dependencies): Promise<Portal> {
  const saved = await file.read()
  const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [])
  let email = isRecord(saved) && typeof saved['email'] === 'string' ? saved['email'] : ''
  let remember = !isRecord(saved) || saved['remember'] !== false
  const linked = new Set(listOf(isRecord(saved) ? saved['linked'] : null))
  const quiet = new Set(listOf(isRecord(saved) ? saved['quiet'] : null))
  const save = (): Promise<void> => file.write({ email, remember, linked: [...linked], quiet: [...quiet] })
  const keep = async (address: string, isKept: boolean): Promise<void> => {
    email = isKept ? address : ''
    remember = isKept
    await save()
  }

  let pending: Pending | null = null
  let waiting: AbortController | null = null
  const current = (): Pending | null => (pending && pending.until > now() ? pending : (pending = null))
  const state = async (): Promise<AuthState> => {
    const step = current()
    const door: Door = { email: step?.email ?? email, remember: step?.remember ?? remember, ask: step ? (step.password === null ? 'new' : 'old') : null }
    return { ...(await auth.state()), door }
  }
  const entered = async (code: string | null = null, scope: Entered['scope'] = 'here', notice = ''): Promise<Entered> => ({ state: await state(), code, scope, notice })

  /** From here on the sign-in lies in the account's own safe. */
  const handOver = async (address: string, known: Arrival['known']): Promise<void> => {
    const session = await remote.hand()
    const account = opened()
    if (!session || !account) return
    linked.add(address)
    await save()
    await account.adopt(session, known)
    // Only forgotten in the pocket. Signing out would end it on the server.
    await remote.take('{}')
  }
  const isWrong = (error: unknown): boolean => (error instanceof AuthError && error.isWrong) || (error instanceof CloudCopyError && (error.code === 'sign-in' || error.code === 'code'))
  const goodPassword = (password: string, address: string): void => {
    const problem = passwordProblem(password, address)
    if (problem) throw new AuthError(problem)
  }
  const requireRoom = async (): Promise<void> => {
    if (!(await auth.state()).mayRegister) throw new AuthError('New accounts are switched off on this computer. Ask its administrator.')
  }
  const addressOf = (text: string): string => {
    const address = cleanEmail(text)
    if (!isEmail(address)) throw new AuthError('That isn’t a full email address.')
    return address
  }

  /** The online sign-in worked. Now the account here is opened, made, or has to be brought up to date. */
  const settle = async (arrived: Omit<Pending, 'until' | 'password'> & { password: string }): Promise<Entered> => {
    const { email: address, password, code } = arrived
    if (auth.has(address)) {
      pending = { ...arrived, until: now() + PENDING_MS }
      return entered()
    }
    const made = await auth.register({ email: address, password, ...(code ? { code } : {}) })
    pending = null
    await keep(address, arrived.remember)
    await handOver(address, arrived.known)
    return entered(made.code, code ? 'both' : 'here')
  }

  return {
    state,
    isLinked: (address) => linked.has(cleanEmail(address)),

    async signIn({ email: text, password, remember: isKept }) {
      const address = addressOf(text)
      pending = null
      if (auth.has(address)) {
        try {
          await auth.signIn({ email: address, password })
          await keep(address, isKept)
          // The work is open already, so nobody waits for the internet.
          void opened()?.renew({ email: address, password, remember: isKept }).catch(() => undefined)
          return await entered()
        } catch (error) {
          // It may be the new password, from another computer. An account that was never online has none.
          if (!isWrong(error) || !linked.has(address) || quiet.has(address)) throw error
          const arrived = await remote.signIn({ email: address, password, create: false, remember: isKept }).catch(() => null)
          if (!arrived) throw error
          return settle({ email: address, password, remember: isKept, known: arrived.known, code: null })
        }
      }
      await requireRoom()
      const { known } = await remote.signIn({ email: address, password, create: false, remember: isKept })
      return settle({ email: address, password, remember: isKept, known, code: null })
    },

    async register({ email: text, password, remember: isKept, online }) {
      const address = addressOf(text)
      goodPassword(password, address)
      await requireRoom()
      if (auth.has(address)) throw new AuthError('There is already an account with this email on this computer. Sign in instead. You can connect it online in Settings.')
      if (!online) {
        const { code } = await auth.register({ email: address, password })
        await keep(address, isKept)
        return entered(code)
      }
      const code = newRecoveryCode()
      const { known } = await remote.signIn({ email: address, password, create: true, remember: isKept, recovery: code })
      return settle({ email: address, password, remember: isKept, known, code })
    },

    async recover({ email: text, code, password, remember: isKept }) {
      const address = addressOf(text)
      goodPassword(password, address)
      const isHere = auth.has(address)
      if (!isHere) await requireRoom()
      const next = newRecoveryCode()
      const mayAsk = !isHere || (linked.has(address) && !quiet.has(address))
      let arrived: Arrival | null = null
      let problem: unknown = null
      if (mayAsk) {
        try {
          arrived = await remote.recover({ email: address, code, password, next, remember: isKept })
        } catch (error) {
          problem = error
        }
      }
      if (!isHere) {
        if (!arrived) throw problem
        return settle({ email: address, password, remember: isKept, known: arrived.known, code: next })
      }
      try {
        await auth.recover({ email: address, code, password, next })
      } catch (error) {
        // The code was the online one. This computer still has its own.
        if (!arrived) throw error
        return settle({ email: address, password, remember: isKept, known: arrived.known, code: next })
      }
      await keep(address, isKept)
      if (arrived) await handOver(address, arrived.known)
      return entered(next, arrived ? 'both' : 'here', mayAsk && !arrived ? `Your online password is still the old one. ${problem instanceof CloudCopyError ? problem.message : ''}`.trim() : '')
    },

    async forgot({ email: text, remember: isKept }) {
      const address = addressOf(text)
      if (!auth.has(address)) await requireRoom()
      waiting?.abort()
      const control = new AbortController()
      waiting = control
      pending = null
      try {
        // Whatever a half-finished try left behind.
        await remote.signOut()
        const { code, verifier } = await signInWithMail({ email: address, remote, signal: control.signal, ...(port ? { port } : {}) })
        const { known } = await remote.exchange(code, verifier, { forgot: true, remember: isKept })
        // The link says whose it is, whatever was typed here.
        const owner = (await remote.account())?.email ?? address
        pending = { email: owner, password: null, remember: isKept, known, code: null, until: now() + PENDING_MS }
        return await entered()
      } finally {
        if (waiting === control) waiting = null
      }
    },
    async setPassword(password) {
      const step = current()
      if (!step || step.password !== null) throw new AuthError('That took too long. Ask for a new link.')
      goodPassword(password, step.email)
      await remote.setPassword({ password: '', next: password })
      return settle({ ...step, password })
    },

    async bring(old) {
      const step = current()
      if (!step || step.password === null) throw new AuthError('That took too long. Sign in again.')
      const { email: address, password } = step
      const next = step.code ?? newRecoveryCode()
      const isCode = readRecoveryCode(old) !== null
      if (isCode) await auth.recover({ email: address, code: old, password, next })
      else {
        await auth.signIn({ email: address, password: old })
        await auth.changePassword({ password: old, next: password })
        if (step.code) await auth.renewCode(password, step.code)
      }
      pending = null
      await keep(address, step.remember)
      await handOver(address, step.known)
      return entered(isCode || step.code ? next : null, step.code ? 'both' : 'here')
    },

    async cancel() {
      waiting?.abort()
      if (current()) {
        pending = null
        await remote.signOut()
      }
      return entered()
    },

    async changePassword({ password, next }) {
      await auth.changePassword({ password, next })
      const me = (await auth.state()).me
      const account = opened()
      if (!me || !account || !linked.has(me.email)) return { state: await state(), notice: '' }
      try {
        await account.setPassword({ password, next })
        return { state: await state(), notice: 'It’s the new password of your online account too. Your other devices were signed out of it.' }
      } catch (error) {
        const reason = error instanceof CloudCopyError ? error.message : ''
        return { state: await state(), notice: `Changed on this computer. Your online account still has the old one. ${reason}`.trim() }
      }
    },

    async link(address, change) {
      const name = cleanEmail(address)
      if (change.linked !== undefined) change.linked ? linked.add(name) : linked.delete(name)
      if (change.quiet !== undefined) change.quiet ? quiet.add(name) : quiet.delete(name)
      await save()
    }
  }
}

