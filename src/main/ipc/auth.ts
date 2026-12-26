import type { BrowserWindow } from 'electron'
import type { WorkReply } from '@shared/engineering'
import { IPC } from '@shared/ipc'
import { EMAIL_MAX, IDLE_CHOICES, PASSWORD, type AuthState, type Policy, type Role } from '@shared/security'
import type { Portal } from '../account/portal'
import { AuthError, type Auth } from '../security/auth'
import { isRecord } from '../services/guards'
import { CloudCopyError } from '../sync/remote'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

/** An answer the window can show. The text of any other fault stays here, it could say too much. */
async function reply<T>(run: () => Promise<T> | T): Promise<WorkReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (error instanceof AuthError || error instanceof CloudCopyError) return { ok: false, message: error.message }
    console.error('[jay] An account action failed', error instanceof Error ? `${error.name} ${'code' in error ? String(error.code) : ''}` : '')
    return { ok: false, message: 'That didn’t work. Nothing was changed. Check that there’s room on the disk, then try again.' }
  }
}

const ID = /^[0-9a-f-]{36}$/
/** The messages never repeat what was sent, because it may be a password. */
function text(value: unknown, most: number): string {
  if (typeof value !== 'string' || value.length > most) throw new TypeError('Not a text of the right length')
  return value
}
function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError('Not an object')
  return value
}
const MOST_PASSWORD = PASSWORD.max * 4
const password = (value: unknown): string => text(value, MOST_PASSWORD)
const code = (value: unknown): string => text(value, 100)
export function parseAccountId(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new TypeError('Not an account')
  return value
}
const parseWho = (value: unknown): { email: string; remember: boolean } => {
  const input = record(value)
  return { email: text(input['email'], EMAIL_MAX), remember: input['remember'] === true }
}
export const parseEntrance = (value: unknown): { email: string; password: string; remember: boolean } => ({ ...parseWho(value), password: password(record(value)['password']) })
export const parseRegistration = (value: unknown): { email: string; password: string; remember: boolean; online: boolean } => ({ ...parseEntrance(value), online: record(value)['online'] === true })
export const parseRecovery = (value: unknown): { email: string; code: string; password: string; remember: boolean } => ({ ...parseEntrance(value), code: code(record(value)['code']) })
export const parseNewPassword = (value: unknown): { password: string; next: string } => {
  const input = record(value)
  return { password: password(input['password']), next: password(input['next']) }
}
export function parseRole(value: unknown): { id: string; role: Role; password: string } {
  const input = record(value)
  if (input['role'] !== 'admin' && input['role'] !== 'user') throw new TypeError('Unknown role')
  return { id: parseAccountId(input['id']), role: input['role'], password: password(input['password']) }
}
export const parseRemoval = (value: unknown): { id: string; password: string } => {
  const input = record(value)
  return { id: parseAccountId(input['id']), password: password(input['password']) }
}
export function parsePolicy(value: unknown): { policy: Policy; password: string } {
  const input = record(value)
  const { registration, idleMinutes } = record(input['policy'])
  const minutes = IDLE_CHOICES.find((choice) => choice === idleMinutes)
  if (typeof registration !== 'boolean' || !minutes) throw new TypeError('Unknown settings')
  return { policy: { registration, idleMinutes: minutes }, password: password(input['password']) }
}

/** The only handlers there are while nobody is signed in. Those for administrators ask for the role themselves. */
export function registerAuth(handle: Handle, auth: Auth, portal: Portal, flushed: () => void): void {
  const signedIn = async ({ code: shown }: { code: string }): Promise<{ state: AuthState; code: string }> => ({ state: await portal.state(), code: shown })
  handle(IPC.authState, () => portal.state())
  handle(IPC.authRegister, (_, input) => reply(async () => portal.register(parseRegistration(input))))
  handle(IPC.authSignIn, (_, input) => reply(async () => portal.signIn(parseEntrance(input))))
  handle(IPC.authRecover, (_, input) => reply(async () => portal.recover(parseRecovery(input))))
  handle(IPC.authForgot, (window, input) =>
    reply(async () => {
      const entered = await portal.forgot(parseWho(input))
      // The browser is in front now, so JAY says that it goes on here.
      if (!window.isDestroyed()) window.focus()
      return entered
    })
  )
  handle(IPC.authNewPassword, (_, input) => reply(async () => portal.setPassword(password(input))))
  handle(IPC.authBring, (_, input) => reply(async () => portal.bring(password(input))))
  handle(IPC.authCancel, () => reply(portal.cancel))
  handle(IPC.authSignOut, () => auth.signOut())
  handle(IPC.authFlushed, () => flushed())
  handle(IPC.authPassword, (_, input) => reply(async () => portal.changePassword(parseNewPassword(input))))
  handle(IPC.authCode, (_, input) => reply(async () => signedIn(await auth.renewCode(password(input)))))
  handle(IPC.authProve, (_, input) => reply(async () => {
    await auth.prove(code(input))
    return portal.state()
  }))
  handle(IPC.authActivity, () => reply(() => auth.activity()))
  handle(IPC.authDelete, (_, input) => reply(async () => auth.deleteMine(password(input))))
  handle(IPC.securityOverview, () => reply(() => auth.overview()))
  handle(IPC.securityRole, (_, input) => reply(async () => auth.setRole(parseRole(input))))
  handle(IPC.securityRemove, (_, input) => reply(async () => auth.removeAccount(parseRemoval(input))))
  handle(IPC.securityAllow, (_, input) => reply(async () => auth.allowAgain(parseAccountId(input))))
  handle(IPC.securityPolicy, (_, input) => reply(async () => auth.setPolicy(parsePolicy(input))))
  handle(IPC.securitySee, () => reply(() => auth.see()))
}
