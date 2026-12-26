import { INTEGRATIONS, readAdminLog, readOverview, readStanding, readUsers, type AdminAction, type AdminEvent, type AdminOverview, type IntegrationId, type Standing, type UserFilter, type UserPage } from '@shared/admin'
import { isRecord } from '@shared/fields'
import { findProvider, type CloudProviderId } from '@shared/providers'
import type { JsonFile } from '../services/jsonFile'
import { CloudCopyError, type Remote } from '../sync/remote'

/** What the database answers when it says no. */
const REASONS: Record<string, string> = {
  'not-allowed': 'Your online account isn’t an administrator of JAY.',
  password: 'Enter the password of your online account again. If you signed in with Google or Apple, set a password first.',
  unconfirmed: 'Confirm the email address of this account first.',
  code: 'That code isn’t right, was used already, or ran out after its hour. Make a new one in the Supabase dashboard.',
  gone: 'This account isn’t there any more.',
  owner: 'Nobody can change the owner here. A new code from the Supabase dashboard moves the ownership.',
  'owner-only': 'Only the owner can do this.',
  self: 'Another administrator has to do this for your account.',
  admin: 'Take away their administrator role first.',
  suspended: 'This account is suspended. End that first.',
  past: 'That day is already over.'
}

export interface Admin {
  /** What the server last said, or null for someone who isn't signed in. */
  standing: () => Standing | null
  /** Asks the server. Keeps the last answer when it can't be reached. */
  refresh: () => Promise<void>
  /** After signing out. */
  forget: () => Promise<void>
  /** Why the owner of JAY doesn't let this be used, or null. */
  blockedProvider: (id: CloudProviderId) => string | null
  blockedIntegration: (id: IntegrationId) => string | null
  /** Makes whoever is signed in the owner. */
  claim: (code: string, password: string) => Promise<Standing | null>
  overview: () => Promise<AdminOverview>
  users: (question: { search: string; filter: UserFilter; offset: number }) => Promise<UserPage>
  log: (before: number | null) => Promise<AdminEvent[]>
  act: (action: AdminAction, password: string) => Promise<AdminOverview>
}

interface Dependencies {
  remote: Pick<Remote, 'account' | 'access' | 'administer' | 'claim' | 'prove'>
  file: JsonFile
  now: () => number
}

/** Holds no rights of its own: every answer comes from the database, which checks the sign-in each time. */
export async function createAdmin({ remote, file, now }: Dependencies): Promise<Admin> {
  const saved = await file.read()
  let known: { account: string; standing: Standing } | null = null
  if (isRecord(saved) && typeof saved['account'] === 'string' && typeof saved['at'] === 'number') {
    const standing = readStanding(saved['standing'], saved['at'])
    if (standing) known = { account: saved['account'], standing }
  }
  const forget = async (): Promise<void> => {
    if (!known) return
    known = null
    await file.write({})
  }
  const refresh = async (): Promise<void> => {
    const account = await remote.account()
    if (!account) return forget()
    // The answer about someone else says nothing about this one.
    if (known && known.account !== account.id) await forget()
    const at = now()
    const standing = readStanding(await remote.access(), at)
    // They can have signed out, or in as someone else, while the question was on its way.
    if (!standing || (await remote.account())?.id !== account.id) return
    known = { account: account.id, standing }
    await file.write({ account: account.id, at, standing })
  }
  const checked = (answer: unknown): unknown => {
    const reason = isRecord(answer) ? answer['error'] : null
    if (typeof reason === 'string') throw new CloudCopyError(REASONS[reason] ?? 'The server refused this.')
    return answer
  }
  const ask = async (action: string, input: object = {}): Promise<unknown> => checked(await remote.administer(action, input))
  const overview = async (): Promise<AdminOverview> => {
    const read = readOverview(await ask('overview'))
    if (!read) throw new CloudCopyError('Supabase answered with something JAY doesn’t understand.')
    return read
  }
  const settings = (): Standing['settings'] | undefined => known?.standing.settings

  return {
    standing: () => known?.standing ?? null,
    refresh,
    forget,
    blockedProvider: (id) => (settings()?.blockedProviders.includes(id) ? `JAY’s administrator switched ${findProvider(id)?.name ?? id} off.` : null),
    blockedIntegration: (id) => (settings()?.blockedIntegrations.includes(id) ? `JAY’s administrator switched this off: ${INTEGRATIONS[id].name}.` : null),
    async claim(code, password) {
      await remote.prove(password)
      checked(await remote.claim(code))
      await refresh()
      return known?.standing ?? null
    },
    overview,
    users: async (question) => readUsers(await ask('users', question)),
    log: async (before) => readAdminLog(await ask('log', before === null ? {} : { before })),
    async act({ type, ...input }, password) {
      await remote.prove(password)
      await ask(type, 'settings' in input ? input.settings : input)
      // The settings hold here too.
      if (type === 'settings') await refresh().catch(() => undefined)
      return overview()
    }
  }
}
