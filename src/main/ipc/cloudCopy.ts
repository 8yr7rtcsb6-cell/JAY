import type { BrowserWindow } from 'electron'
import type { Credentials } from '@shared/cloudCopy'
import type { WorkReply } from '@shared/engineering'
import { IPC } from '@shared/ipc'
import { PASSWORD, passwordProblem } from '@shared/security'
import { isRecord } from '../services/guards'
import type { CloudCopy } from '../sync/cloudCopy'
import { CloudCopyError } from '../sync/remote'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

export function parseCredentials(value: unknown): Credentials {
  if (!isRecord(value) || typeof value['email'] !== 'string' || typeof value['password'] !== 'string') throw new TypeError('Invalid sign-in')
  const email = value['email'].trim()
  const { password } = value
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new CloudCopyError('That isn’t an email address.')
  const create = value['create'] === true
  if (password.length > PASSWORD.max * 4) throw new TypeError('Invalid sign-in')
  const problem = create ? passwordProblem(password, email) : null
  if (problem) throw new CloudCopyError(problem)
  return { email, password, create }
}

export async function reply<T>(run: () => Promise<T>): Promise<WorkReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (error instanceof CloudCopyError) return { ok: false, message: error.message }
    throw error
  }
}

export function registerCloudCopy(handle: Handle, copy: CloudCopy): void {
  handle(IPC.copyState, () => reply(copy.state))
  handle(IPC.copySignOut, () => reply(copy.signOut))
  handle(IPC.copySync, () => reply(copy.sync))
  handle(IPC.copyErase, () => reply(copy.erase))
}
