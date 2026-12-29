import { INTEGRATIONS, readAdminLog, readOverview, readStanding, readUsers, type AdminAction, type AdminEvent, type AdminOverview, type IntegrationId, type Standing, type UserFilter, type UserPage } from '@shared/admin'
import { isRecord } from '@shared/fields'
import { ODD_ANSWER, readOnlineEvents, readStatus, type OnlineEvent, type ServerStatus } from '@shared/online'
import { findProvider, type CloudProviderId } from '@shared/providers'
import type { JsonFile } from '../services/jsonFile'
import { CloudCopyError, type Remote } from '../sync/remote'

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
  /** Sign-ins and what went wrong with them, of all accounts. */
  security: (before: number | null) => Promise<OnlineEvent[]>
  status: () => Promise<ServerStatus>
  act: (action: AdminAction, password: string) => Promise<AdminOverview>
}

interface Dependencies {
  remote: Pick<Remote, 'account' | 'access' | 'administer' | 'claim' | 'prove'>
  file: JsonFile
  now: () => number
}

/** Holds no rights of its own: every answer comes from the server, which checks the sign-in each time. */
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
  const overview = async (): Promise<AdminOverview> => {
    const read = readOverview(await remote.administer('overview', {}))
    if (!read) throw new CloudCopyError(ODD_ANSWER)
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
      await remote.claim(code)
      await refresh()
      return known?.standing ?? null
    },
    overview,
    users: async (question) => readUsers(await remote.administer('users', question)),
    log: async (before) => readAdminLog(await remote.administer('log', before === null ? {} : { before })),
    security: async (before) => readOnlineEvents(await remote.administer('security', before === null ? {} : { before })),
    status: async () => readStatus(await remote.administer('status', {})),
    async act({ type, ...input }, password) {
      await remote.prove(password)
      await remote.administer(type, 'settings' in input ? input.settings : input)
      // The settings hold here too.
      if (type === 'settings' || type === 'sell') await refresh().catch(() => undefined)
      return overview()
    }
  }
}
