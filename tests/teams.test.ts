import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPocket, createRemote } from '../src/main/sync/remote'
import { readStanding, readUsers, type Standing } from '../src/shared/admin'
import { accessFor, GRANT_TRUST_MS, type Access } from '../src/shared/plans'
import { parseTeamAction, readTeamState, type TeamState } from '../src/shared/team'
import { openOnline, serveOnline, type Online, type Reply } from './onlineServer'

const PASSWORD = 'quiet marble lantern'
let online: Online
type Who = Record<string, unknown>

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  online = await openOnline()
}, 60_000)
afterAll(() => online.db.close())
beforeEach(() => online.empty())

let places = 0
/** Everyone from a place of their own, so that no limit for a network gets in the way. */
const register = async (name: string): Promise<Who> => {
  const ip = `198.51.${++places % 250}.7`
  return { ...(await online.post('register', { email: `${name}@example.com`, password: PASSWORD, remember: true }, { ip })).value, ip }
}
const idOf = (who: Who): string => (who['account'] as { id: string }).id
const team = (who: Who, action: string, input: object = {}): Promise<Reply> => online.post('team', { action, ...input }, who)
const stateOf = async (who: Who): Promise<TeamState> => readTeamState((await team(who, 'look')).value)
const standingOf = async (who: Who): Promise<Who> => (await online.post('me', {}, who)).value?.['standing'] as Who
const accessOf = async (who: Who, later = 0): Promise<Access> => accessFor({ now: Date.now() + later, standing: readStanding(await standingOf(who), Date.now()) })
/** As if they had bought it. */
const pay = (who: Who, plan = 'enterprise'): Promise<unknown> =>
  online.db.query("insert into private.subscriptions (account, plan, billing, started_at, paid_until) values ($1, $2, 'monthly', now() - interval '1 day', now() + interval '1 month') on conflict (account) do update set plan = excluded.plan", [idOf(who), plan])
const stopPaying = (who: Who): Promise<unknown> => online.db.query('delete from private.subscriptions where account = $1', [idOf(who)])
const invite = async (boss: Who): Promise<string> => String((await team(boss, 'invite')).value?.['code'])

async function made(): Promise<Who> {
  const boss = await register('boss')
  await pay(boss)
  expect(await team(boss, 'make', { name: ' Rocket works ' })).toMatchObject({ ok: true })
  return boss
}
async function joined(boss: Who, name: string): Promise<Who> {
  const who = await register(name)
  expect(await team(who, 'join', { code: await invite(boss) })).toMatchObject({ ok: true })
  return who
}

describe('a team', () => {
  it('gives its people Enterprise, and says where it comes from', async () => {
    const boss = await made()
    const maya = await joined(boss, 'maya')
    expect(await accessOf(maya)).toMatchObject({ plan: 'enterprise', decided: 'team', until: null, mayPick: false, subscription: null, limits: { simulationSeconds: 180, councilSeats: 5 }, premium: { cad: true, machines: true } })
    expect(await accessOf(boss)).toMatchObject({ plan: 'enterprise', decided: null, subscription: { plan: 'enterprise' } })
    expect(await stateOf(boss)).toMatchObject({ mayMake: true, team: { name: 'Rocket works', isOwner: true, isOpen: true, seats: 5, members: [{ id: idOf(maya), email: 'maya@example.com' }], invites: [] } })
  })

  it('can only be made by someone with Enterprise of their own', async () => {
    const who = await register('someone')
    expect(await team(who, 'make', { name: 'Free lunch' })).toMatchObject({ error: 'team-plan' })
    await pay(who, 'professional')
    expect(await team(who, 'make', { name: 'Free lunch' })).toMatchObject({ error: 'team-plan' })
    const maya = await joined(await made(), 'maya')
    expect(await stateOf(maya)).toMatchObject({ mayMake: false })
    expect(await team(maya, 'make', { name: 'A chain' })).toMatchObject({ error: 'team-plan' })
    for (const action of ['invite', 'rename', 'end']) expect(await team(maya, action, { name: 'Mine now' })).toMatchObject({ error: 'no-team' })
  })

  it('has five places, counting its owner and codes that wait', async () => {
    const boss = await made()
    const people = [await joined(boss, 'a'), await joined(boss, 'b')]
    const code = await invite(boss)
    await invite(boss)
    expect(await team(boss, 'invite')).toMatchObject({ error: 'team-full' })
    const [waiting] = (await stateOf(boss)).team?.invites ?? []
    expect(await team(boss, 'uninvite', { id: waiting?.id })).toMatchObject({ ok: true })
    const late = await register('late')
    expect(await team(late, 'join', { code })).toMatchObject({ error: 'team-code' })
    expect(await team(late, 'join', { code: await invite(boss) })).toMatchObject({ ok: true })
    await team(boss, 'remove', { id: idOf(people[0] ?? {}) })
    expect(await accessOf(people[0] ?? {})).toMatchObject({ plan: 'community', decided: null })
    expect(await accessOf(people[1] ?? {})).toMatchObject({ plan: 'enterprise' })
  })

  it('stays within its places when codes were left over from before', async () => {
    const boss = await made()
    const code = await invite(boss)
    for (const name of ['a', 'b', 'c', 'd']) await online.db.query("insert into private.team_members (account, team) select $1, id from private.teams", [idOf(await register(name))])
    expect(await team(await register('late'), 'join', { code })).toMatchObject({ error: 'team-full' })
  })

  it('takes a code once, for seven days, and not to open an account', async () => {
    const boss = await made()
    const code = await invite(boss)
    expect(code).toMatch(/^(\w{4}-){7}\w{4}$/)
    expect(JSON.stringify((await online.db.query('select i.*, encode(hash, $1) h from private.team_invites i', ['hex'])).rows)).not.toContain(code)
    expect((await stateOf(boss)).code).toBeNull()
    expect(await online.post('recover', { email: 'boss@example.com', code, password: 'another good lantern' })).toMatchObject({ error: 'code' })
    expect(await team(boss, 'join', { code })).toMatchObject({ error: 'in-team' })
    // Forgives how someone types it.
    expect(await team(await register('a'), 'join', { code: ` ${code.toLowerCase().replaceAll('-', ' ')} ` })).toMatchObject({ ok: true })
    const other = await register('b')
    expect(await team(other, 'join', { code })).toMatchObject({ error: 'team-code' })
    const old = await invite(boss)
    await online.db.exec("update private.team_invites set until = now() - interval '1 second'")
    expect(await team(other, 'join', { code: old })).toMatchObject({ error: 'team-code' })
    expect(await team(other, 'join', { code: 'hello' })).toMatchObject({ error: 'team-code' })
    let wait: Reply | undefined
    for (let index = 0; index < 11; index++) wait = await team(other, 'join', { code: 'hello' })
    expect(wait).toMatchObject({ status: 429, error: 'wait' })
  })

  it('is a place in one team only', async () => {
    const boss = await made()
    const maya = await joined(boss, 'maya')
    const second = await register('second')
    await pay(second)
    await team(second, 'make', { name: 'Second' })
    const code = await invite(second)
    expect(await team(maya, 'join', { code })).toMatchObject({ error: 'in-team' })
    expect(await team(boss, 'join', { code })).toMatchObject({ error: 'in-team' })
    expect(await team(maya, 'leave')).toMatchObject({ ok: true, value: { team: null } })
    expect(await accessOf(maya)).toMatchObject({ plan: 'community' })
    expect(await team(maya, 'join', { code })).toMatchObject({ ok: true })
    // Nobody can touch the people of another team.
    expect(await team(boss, 'remove', { id: idOf(maya) })).toMatchObject({ ok: true })
    expect(await accessOf(maya)).toMatchObject({ plan: 'enterprise' })
  })

  it('pauses without the owner’s plan, and opens again with it', async () => {
    const boss = await made()
    const maya = await joined(boss, 'maya')
    const code = await invite(boss)
    for (const less of [(): Promise<unknown> => stopPaying(boss), (): Promise<unknown> => pay(boss, 'professional')]) {
      await less()
      expect(await accessOf(maya)).toMatchObject({ plan: 'community', decided: null })
      expect(await stateOf(maya)).toMatchObject({ team: { isOpen: false } })
      expect(await team(boss, 'invite')).toMatchObject({ error: 'team-plan' })
      expect(await team(await register(`late${places}`), 'join', { code })).toMatchObject({ error: 'team-paused' })
    }
    await pay(boss)
    expect(await accessOf(maya)).toMatchObject({ plan: 'enterprise', decided: 'team' })
  })

  it('also comes with Enterprise as a gift, and never beats what the administrator closed', async () => {
    const boss = await register('boss')
    const maya = await register('maya')
    await online.db.query("insert into private.members (user_id, access, access_plan) values ($1, 'granted', 'enterprise')", [idOf(boss)])
    await team(boss, 'make', { name: 'Gift' })
    await team(maya, 'join', { code: await invite(boss) })
    expect(await accessOf(maya)).toMatchObject({ plan: 'enterprise', decided: 'team' })
    await online.db.query("insert into private.members (user_id, access) values ($1, 'revoked')", [idOf(maya)])
    expect(await accessOf(maya)).toMatchObject({ plan: 'community', decided: 'revoked' })
    await online.db.query('update private.members set access = null, suspended_at = now() where user_id = $1', [idOf(maya)])
    expect(await accessOf(maya)).toMatchObject({ plan: 'community', decided: 'suspended' })
    await team(maya, 'leave')
    expect(await team(maya, 'join', { code: await invite(boss) })).toMatchObject({ error: 'team-closed' })
    // A suspended owner takes the team's plan along.
    await online.db.query('update private.members set suspended_at = null where user_id = $1', [idOf(maya)])
    await team(maya, 'join', { code: await invite(boss) })
    await online.db.query('update private.members set suspended_at = now() where user_id = $1', [idOf(boss)])
    expect(await accessOf(maya)).toMatchObject({ plan: 'community' })
  })

  it('leaves someone’s own payment and gift as they are', async () => {
    const boss = await made()
    const maya = await joined(boss, 'maya')
    await pay(maya, 'maker')
    expect(await accessOf(maya)).toMatchObject({ plan: 'enterprise', decided: 'team', subscription: { plan: 'maker' } })
    await online.db.query("insert into private.members (user_id, access, access_plan, access_until) values ($1, 'granted', 'professional', now() + interval '1 day')", [idOf(maya)])
    expect(readStanding(await standingOf(maya), 0)).toMatchObject({ access: 'granted', given: 'professional', until: expect.any(Number) as number })
    await team(maya, 'leave')
    expect(await accessOf(maya)).toMatchObject({ plan: 'professional', decided: 'granted', until: expect.any(Number) as number, subscription: { plan: 'maker' } })
  })

  it('tells people in it nothing about each other', async () => {
    const boss = await made()
    const maya = await joined(boss, 'maya')
    await joined(boss, 'noor')
    const seen = JSON.stringify([(await team(maya, 'look')).value, await standingOf(maya)])
    expect(seen).toContain('boss@example.com')
    expect(seen).not.toContain('noor')
    const outside = await register('outside')
    expect(await stateOf(outside)).toEqual({ team: null, mayMake: false, code: null })
    expect(await online.post('team', { action: 'look' })).toMatchObject({ error: 'session' })
  })

  it('ends with its owner’s word or account, and everyone keeps theirs', async () => {
    const boss = await made()
    const maya = await joined(boss, 'maya')
    expect(await team(boss, 'end')).toMatchObject({ ok: true, value: { team: null } })
    expect(await accessOf(maya)).toMatchObject({ plan: 'community' })
    expect((await online.post('activity', {}, maya)).value).toMatchObject([{ type: 'team-removed', detail: 'Rocket works', device: '', network: '' }, { type: 'team-joined' }, { type: 'registered' }])
    await team(boss, 'make', { name: 'Again' })
    await team(maya, 'join', { code: await invite(boss) })
    await stopPaying(boss)
    expect(await online.post('delete', { password: PASSWORD }, boss)).toMatchObject({ ok: true })
    expect(await stateOf(maya)).toMatchObject({ team: null })
  })

  it('looks like a gift to JAY from before there were teams', async () => {
    const maya = await joined(await made(), 'maya')
    expect(await standingOf(maya)).toMatchObject({ access: 'granted', given: 'enterprise', until: null, kind: 'PROFESSIONAL', gift: null })
  })

  it('refuses what makes no sense', async () => {
    const boss = await made()
    for (const [action, input] of [['nonsense', {}], ['rename', { name: 'x'.repeat(61) }], ['remove', { id: 'me' }], ['join', {}]] as const) expect(await team(boss, action, input)).toMatchObject({ error: 'input' })
    expect(await team(boss, 'rename', { name: '   ' })).toMatchObject({ error: 'team-name' })
    expect(await team(boss, 'rename', { name: 'Rocket lab' })).toMatchObject({ value: { team: { name: 'Rocket lab' } } })
    for (const bad of [null, {}, { action: 'nonsense' }, { action: 'make', name: ' ' }, { action: 'remove', id: '1' }, { action: 'join', code: 7 }]) expect(() => parseTeamAction(bad)).toThrow(TypeError)
    expect(parseTeamAction({ action: 'make', name: ' Rocket ', more: 1 })).toEqual({ action: 'make', name: 'Rocket' })
  })
})

describe('JAY’s side of teams', () => {
  it('works offline for a month, then asks', () => {
    const standing = { at: 0, team: { name: 'T', owner: 'o', isOwner: false, isOpen: true }, access: null, given: null, until: null, role: null, suspended: false, selling: 'live', subscription: null, settings: { openProfessional: false, community: [], blockedProviders: [], blockedIntegrations: [], notice: '' } } satisfies Standing
    expect(accessFor({ now: GRANT_TRUST_MS - 1, standing }).plan).toBe('enterprise')
    expect(accessFor({ now: GRANT_TRUST_MS, standing }).plan).toBe('community')
  })

  it('goes through JAY’s own connection, and the administrator sees who is where', async () => {
    const { project, close } = await serveOnline(online)
    const remote = createRemote({ project, vault: createPocket(), mayConnect: () => true })
    await remote.signIn({ email: 'chief@example.com', password: PASSWORD, create: true })
    await remote.prove(PASSWORD)
    await remote.claim(await online.ownerCode())
    expect(await remote.team({ action: 'make', name: 'Crew' })).toMatchObject({ team: { name: 'Crew', isOwner: true } })
    const { code } = await remote.team({ action: 'invite' })
    await team(await register('maya'), 'join', { code })
    const { users } = readUsers(await remote.administer('users', { search: '', filter: 'all', offset: 0 }))
    expect(users.map((user) => [user.email, user.plan, user.team])).toEqual([['maya@example.com', 'enterprise', { name: 'Crew', isOwner: false }], ['chief@example.com', 'enterprise', { name: 'Crew', isOwner: true }]])
    close()
  })
})
