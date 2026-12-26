import type { PGlite } from '@electric-sql/pglite'
import { mkdtemp, readFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdmin, type Admin } from '../src/main/account/admin'
import { createVault } from '../src/main/cloud/vault'
import { parseAdminAction, parseClaim, parseUserQuestion } from '../src/main/ipc/admin'
import { createPlan } from '../src/main/plan/plan'
import { createRemote, type Remote } from '../src/main/sync/remote'
import { DEFAULT_APP, readStanding, type Standing } from '../src/shared/admin'
import { accessFor, GRANT_TRUST_MS, periodEnd } from '../src/shared/plans'
import { openDatabase, queryAs, serveSupabase, type Caller } from './fakeSupabase'
import { plainFile, testSeal } from './safe'

const OWNER = '00000000-0000-4000-8000-000000000001'
const HELPER = '00000000-0000-4000-8000-000000000002'
const USER = '00000000-0000-4000-8000-000000000003'
const OTHER = '00000000-0000-4000-8000-000000000004'
let db: PGlite

beforeAll(async () => {
  db = await openDatabase()
}, 60_000)
afterAll(() => db.close())

beforeEach(async () => {
  await db.exec(`
    truncate auth.users cascade; truncate private.admin_log, private.owner_code;
    update private.app set setup_at = null, settings = '{"openProfessional": true, "community": [], "blockedProviders": [], "blockedIntegrations": [], "notice": ""}';
    insert into auth.users (id, email, email_confirmed_at) values ('${OWNER}', 'owner@example.com', now()), ('${HELPER}', 'helper@example.com', now()), ('${USER}', 'user@example.com', now()), ('${OTHER}', 'other@example.com', null);
  `)
})

const as = <T>(who: string | null, sql: string, values: unknown[] = [], caller: Caller = {}): Promise<T[]> => queryAs<T>(db, who, sql, values, caller)
type Answer = Record<string, unknown>
const admin = async (who: string, action: string, input: object = {}, caller: Caller = {}): Promise<Answer> => (await as<{ value: Answer }>(who, 'select public.jay_admin($1, $2) as value', [action, JSON.stringify(input)], caller))[0]?.value ?? {}
const claim = async (who: string, code: string, caller: Caller = {}): Promise<Answer> => (await as<{ value: Answer }>(who, 'select public.jay_claim($1) as value', [code], caller))[0]?.value ?? {}
const access = async (who: string): Promise<Answer | null> => (await as<{ value: Answer }>(who, 'select public.jay_access() as value'))[0]?.value ?? null
const newCode = async (): Promise<{ code: string; purpose: string }> => (await db.query<{ code: string; purpose: string }>('select * from private.new_owner_code()')).rows[0] ?? { code: '', purpose: '' }
const log = async (): Promise<string[]> => (await db.query<{ action: string }>('select action from private.admin_log order by id')).rows.map(({ action }) => action)
const OK = { ok: true }

async function withOwner(): Promise<void> {
  expect(await claim(OWNER, (await newCode()).code)).toEqual(OK)
}
async function withHelper(): Promise<void> {
  await withOwner()
  expect(await admin(OWNER, 'role', { id: HELPER, role: 'admin' })).toEqual(OK)
}

describe('setting up the owner', () => {
  it('takes a code only the project’s dashboard can make, once', async () => {
    const { code, purpose } = await newCode()
    expect(purpose).toBe('First setup')
    expect(code).toMatch(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/)
    expect(await claim(USER, 'AAAA-BBBB')).toEqual({ error: 'code' })
    expect(await claim(OWNER, code.toLowerCase().replaceAll('-', ' '))).toEqual(OK)
    expect(await claim(USER, code)).toEqual({ error: 'code' })
    expect((await access(OWNER))?.['role']).toBe('owner')
    expect((await access(USER))?.['role']).toBeNull()
    // Without a new code there is no second setup, not even once the owner's account is gone.
    await db.query('delete from auth.users where id = $1', [OWNER])
    expect(await claim(USER, code)).toEqual({ error: 'code' })
    expect((await newCode()).purpose).toMatch(/^Recovery/)
    expect((await access(USER))?.['role']).toBeNull()
  })

  it('stores no code, and lets one run out', async () => {
    const { code } = await newCode()
    const stored = JSON.stringify((await db.query(`select encode(hash, 'escape') h, * from private.owner_code`)).rows) + JSON.stringify((await db.query('select * from private.admin_log')).rows)
    expect(stored).not.toContain(code.slice(0, 9))
    await db.exec(`update private.owner_code set until = now() - interval '1 second'`)
    expect(await claim(OWNER, code)).toEqual({ error: 'code' })
  })

  it('wants a fresh password and a confirmed email, and keeps the code meanwhile', async () => {
    const { code } = await newCode()
    expect(await claim(OWNER, code, { ago: 400 })).toEqual({ error: 'password' })
    expect(await claim(OWNER, code, { method: 'oauth' })).toEqual({ error: 'password' })
    expect(await claim(OTHER, code)).toEqual({ error: 'unconfirmed' })
    expect(await claim(OWNER, code)).toEqual(OK)
  })

  it('moves the ownership with a new code, and trusts nobody the old one appointed', async () => {
    await withHelper()
    expect(await claim(USER, (await newCode()).code)).toEqual(OK)
    expect([(await access(OWNER))?.['role'], (await access(HELPER))?.['role'], (await access(USER))?.['role']]).toEqual([null, null, 'owner'])
    expect(await admin(OWNER, 'overview')).toEqual({ error: 'not-allowed' })
    expect(await log()).toEqual(['code-made', 'owner-set-up', 'made-admin', 'code-made', 'owner-recovered', 'refused'])
  })
})

describe('everyone else', () => {
  it('gets nothing from the tables, the inner functions or without a sign-in', async () => {
    await withOwner()
    const tries = [
      'select * from private.members', 'select * from private.admin_log', 'select * from private.owner_code', 'update private.app set settings = settings',
      'select * from private.new_owner_code()', `insert into private.members (user_id, role) values ('${USER}', 'admin')`,
      `select private.note('${USER}', 'x')`, 'select * from auth.users'
    ]
    for (const sql of tries) await expect(as(USER, sql), sql).rejects.toThrow(/permission denied/)
    for (const sql of [`select public.jay_admin('overview')`, 'select public.jay_access()', `select public.jay_claim('x')`]) await expect(as(null, sql, [], { role: 'anon' }), sql).rejects.toThrow(/permission denied/)
    await expect(as(null, `select public.jay_admin('overview')`)).rejects.toThrow(/Not signed in/)
  })

  it('is refused every action, and that is on record once a minute', async () => {
    await withOwner()
    for (const action of ['overview', 'users', 'log', 'grant', 'revoke', 'reset', 'suspend', 'restore', 'role', 'settings', 'nonsense']) {
      expect(await admin(USER, action, { id: USER, role: 'admin' })).toEqual({ error: 'not-allowed' })
    }
    expect((await log()).filter((action) => action === 'refused')).toHaveLength(1)
    expect(await access(USER)).toMatchObject({ role: null, access: null, suspended: false })
  })

  it('can’t become an administrator through what it writes about itself', async () => {
    await withOwner()
    await db.query(`update auth.users set raw_user_meta_data = '{"role": "owner", "jay_plan": {"plan": "professional"}}' where id = $1`, [USER])
    expect(await admin(USER, 'overview')).toEqual({ error: 'not-allowed' })
    const [row] = (await admin(OWNER, 'users', { search: 'USER@' }))['users'] as Answer[]
    expect(row).toMatchObject({ email: 'user@example.com', picked: 'professional', role: null, access: null })
  })
})

describe('the owner', () => {
  beforeEach(withOwner)

  it('grants, revokes and resets Professional', async () => {
    const until = Date.now() + 86_400_000
    expect(await admin(OWNER, 'grant', { id: USER, until, note: 'Beta tester' })).toEqual(OK)
    expect(await access(USER)).toMatchObject({ access: 'granted', until })
    expect(await admin(OWNER, 'revoke', { id: USER, note: '' })).toEqual(OK)
    expect(await access(USER)).toMatchObject({ access: 'revoked', until: null })
    expect(await admin(OWNER, 'reset', { id: USER })).toEqual(OK)
    expect(await access(USER)).toMatchObject({ access: null })
    expect(await admin(OWNER, 'grant', { id: USER, until: Date.now() - 1000 })).toEqual({ error: 'past' })
    expect(await admin(OWNER, 'grant', { id: '00000000-0000-4000-8000-00000000000f' })).toEqual({ error: 'gone' })
    expect((await log()).slice(-3)).toEqual(['granted', 'revoked', 'reset'])
  })

  it('needs the password again for every change, but not for looking', async () => {
    const stale = { ago: 301 }
    for (const action of ['grant', 'revoke', 'reset', 'suspend', 'restore', 'role', 'settings']) expect(await admin(OWNER, action, { id: USER }, stale)).toEqual({ error: 'password' })
    expect(await admin(OWNER, 'overview', {}, stale)).toMatchObject({ users: 4, role: 'owner' })
  })

  it('can’t be touched, by itself neither', async () => {
    for (const action of ['revoke', 'suspend', 'role']) expect(await admin(OWNER, action, { id: OWNER, role: 'user' })).toEqual({ error: 'owner' })
    await expect(db.query(`insert into private.members (user_id, role) values ($1, 'owner')`, [USER])).rejects.toThrow(/one_owner/)
  })

  it('finds people, page by page', async () => {
    expect(await admin(OWNER, 'users', { search: '%' })).toEqual({ total: 0, users: [] })
    expect(await admin(OWNER, 'users', { filter: 'admins' })).toMatchObject({ total: 1, users: [{ email: 'owner@example.com' }] })
    expect((await admin(OWNER, 'users', { offset: 3 }))['users']).toHaveLength(1)
  })

  it('stops a suspended account from adding to its cloud copy, not from reading or deleting it', async () => {
    const push = `select * from public.push_library_items('[{"kind": "projects", "id": "a", "base": 0, "folder": null, "data": {}}]')`
    expect(await as(USER, push)).toMatchObject([{ accepted: true }])
    expect(await admin(OWNER, 'suspend', { id: USER })).toEqual(OK)
    await expect(as(USER, push.replace('"a"', '"b"'))).rejects.toThrow(/Suspended/)
    expect(await as(USER, 'select id from public.library_items')).toHaveLength(1)
    expect(await as(USER, 'delete from public.library_items returning id')).toHaveLength(1)
    expect(await admin(OWNER, 'role', { id: USER, role: 'admin' })).toEqual({ error: 'suspended' })
    expect(await admin(OWNER, 'restore', { id: USER })).toEqual(OK)
    expect(await as(USER, push)).toMatchObject([{ accepted: true }])
  })

  it('saves settings that make sense, and refuses others', async () => {
    const good = { openProfessional: false, community: ['cad'], blockedProviders: ['openai'], blockedIntegrations: ['packages'], notice: ' Hello ' }
    expect(await admin(OWNER, 'settings', { ...good, extra: 1 })).toEqual(OK)
    expect((await access(USER))?.['settings']).toEqual({ ...good, notice: 'Hello' })
    for (const bad of [{}, { ...good, community: 'cad' }, { ...good, blockedProviders: [1] }, { ...good, notice: 'x'.repeat(301) }, { ...good, openProfessional: 'yes' }]) await expect(admin(OWNER, 'settings', bad)).rejects.toThrow(/Invalid settings/)
  })
})

describe('an administrator the owner made', () => {
  beforeEach(withHelper)

  it('looks after users, but not after administrators, the owner or itself', async () => {
    expect(await admin(HELPER, 'grant', { id: USER })).toEqual(OK)
    expect(await admin(HELPER, 'role', { id: USER, role: 'admin' })).toEqual({ error: 'owner-only' })
    expect(await admin(HELPER, 'grant', { id: HELPER })).toEqual({ error: 'self' })
    expect(await admin(HELPER, 'revoke', { id: OWNER })).toEqual({ error: 'owner' })
    await admin(OWNER, 'role', { id: USER, role: 'admin' })
    expect(await admin(HELPER, 'revoke', { id: USER })).toEqual({ error: 'owner-only' })
  })

  it('loses everything the moment the owner says so', async () => {
    expect(await admin(OWNER, 'role', { id: HELPER, role: 'user' })).toEqual(OK)
    expect(await admin(HELPER, 'users')).toEqual({ error: 'not-allowed' })
  })

  it('leaves a record the owner can read, with names', async () => {
    await admin(HELPER, 'grant', { id: USER, note: 'Friend' })
    const [last] = (await admin(OWNER, 'log')) as unknown as Answer[]
    expect(last).toMatchObject({ action: 'granted', actor: 'helper@example.com', subject: 'user@example.com', detail: 'No end, Friend' })
  })
})

const cipher = { isSecure: async () => true, seal: async (text: string) => Buffer.from(text).reverse(), open: async (sealed: Buffer) => Buffer.from(sealed).reverse().toString() }
const PASSWORD = 'a long password'

describe('JAY itself', () => {
  const setUp = async (): Promise<{ enter: (email: string) => Promise<{ admin: Admin; remote: Remote; file: string }>; calls: string[]; passes: Map<string, { since: number }>; clock: { now: number } }> => {
    const { server, calls, passes } = serveSupabase(db, [
      { id: OWNER, email: 'owner@example.com', password: PASSWORD },
      { id: USER, email: 'user@example.com', password: PASSWORD }
    ])
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const folder = await mkdtemp(join(tmpdir(), 'jay-admin-'))
    const clock = { now: Date.now() }
    return {
      calls, passes, clock,
      enter: async (email) => {
        const remote = createRemote({ project: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: 'public' }, vault: await createVault(plainFile(join(folder, `${email}.session`)), cipher, testSeal()), mayConnect: () => true })
        await remote.signIn({ email, password: PASSWORD, create: false })
        const file = join(folder, `${email}.json`)
        return { remote, file, admin: await createAdmin({ remote, file: plainFile(file), now: () => clock.now }) }
      }
    }
  }

  it('sets up the owner, gives Professional to someone, and takes it away again', async () => {
    const { enter } = await setUp()
    const { admin: owner } = await enter('owner@example.com')
    const { admin: user } = await enter('user@example.com')
    const { code } = await newCode()
    await expect(user.claim('nonsense', PASSWORD)).rejects.toThrow(/code isn’t right/)
    await expect(owner.claim(code, 'wrong')).rejects.toThrow('That isn’t the password of your online account.')
    expect(await owner.claim(code, PASSWORD)).toMatchObject({ role: 'owner' })

    const plan = createPlan({ subscription: () => null, charging: true, now: Date.now, standing: user.standing })
    await user.refresh()
    expect(plan.access()).toMatchObject({ plan: 'community', decided: null })
    expect(await owner.act({ type: 'grant', id: USER, until: null, note: 'Thanks' }, PASSWORD)).toMatchObject({ granted: 1 })
    await user.refresh()
    expect(plan.access()).toMatchObject({ plan: 'professional', decided: 'granted', limits: { councilSeats: 5 } })
    await owner.act({ type: 'revoke', id: USER, note: '' }, PASSWORD)
    await user.refresh()
    expect(plan.access()).toMatchObject({ plan: 'community', decided: 'revoked' })
    expect(await owner.users({ search: 'user@', filter: 'revoked', offset: 0 })).toMatchObject({ total: 1, users: [{ access: 'revoked' }] })
    expect((await owner.log(null)).map(({ action }) => action)).toEqual(['revoked', 'granted', 'owner-set-up', 'claim-refused', 'code-made'])
  })

  it('refuses a user, whatever the file on their computer says', async () => {
    const { enter } = await setUp()
    const { remote, file } = await enter('user@example.com')
    await plainFile(file).write({ account: USER, at: Date.now(), standing: { role: 'owner', access: 'granted', settings: DEFAULT_APP } })
    const forged = await createAdmin({ remote, file: plainFile(file), now: Date.now })
    expect(forged.standing()?.role).toBe('owner')
    await expect(forged.overview()).rejects.toThrow('isn’t an administrator')
    await expect(forged.act({ type: 'role', id: USER, role: 'admin' }, PASSWORD)).rejects.toThrow('isn’t an administrator')
    await forged.refresh()
    expect(forged.standing()).toMatchObject({ role: null, access: null })
  })

  it('ends the sign-in a fresh password replaces, and stores no password', async () => {
    const { enter, passes } = await setUp()
    const { remote, file } = await enter('owner@example.com')
    expect(passes.size).toBe(2)
    await Promise.all([remote.prove(PASSWORD), remote.access()])
    expect([...passes.keys()]).toHaveLength(3)
    expect(await readFile(file.replace('.json', '.session'), 'utf8')).not.toContain(PASSWORD)
  })

  it('keeps the last answer offline, and forgets it with the sign-in', async () => {
    const { enter } = await setUp()
    await withOwner()
    await admin(OWNER, 'grant', { id: USER })
    const { admin: user, remote, file } = await enter('user@example.com')
    await user.refresh()
    const away = await createAdmin({ remote: { ...remote, access: async () => Promise.reject(new Error('offline')) }, file: plainFile(file), now: Date.now })
    await expect(away.refresh()).rejects.toThrow('offline')
    expect(away.standing()?.access).toBe('granted')
    await remote.signOut()
    await away.refresh()
    expect(away.standing()).toBeNull()
    expect((await createAdmin({ remote, file: plainFile(file), now: Date.now })).standing()).toBeNull()
  })

  it('keeps to what the owner switched off', async () => {
    const { enter } = await setUp()
    await withOwner()
    await admin(OWNER, 'settings', { ...DEFAULT_APP, blockedProviders: ['openai'], blockedIntegrations: ['packages'] })
    const { admin: user } = await enter('user@example.com')
    expect(user.blockedProvider('openai')).toBeNull()
    await user.refresh()
    expect(user.blockedProvider('openai')).toBe('JAY’s administrator switched ChatGPT off.')
    expect(user.blockedProvider('anthropic')).toBeNull()
    expect(user.blockedIntegration('packages')).toMatch(/npm packages/)
  })
})

describe('what a decision does to the plan', () => {
  const now = Date.parse('2027-05-01T00:00:00Z')
  const standing = (change: Partial<Standing>): Standing => ({ role: null, access: null, until: null, suspended: false, settings: DEFAULT_APP, at: now, ...change })
  const planOf = (change: Partial<Standing>, charging = false, picked: 'community' | 'professional' | null = 'professional'): string => accessFor(null, now, charging, picked, standing(change)).plan

  it('gives Professional whatever was picked, also once JAY costs money', () => {
    expect(planOf({ access: 'granted' }, true, 'community')).toBe('professional')
    expect(planOf({ role: 'owner' }, true)).toBe('professional')
    expect(planOf({ role: 'admin' }, true)).toBe('community')
    expect(planOf({ access: 'granted', until: now }, true)).toBe('community')
    expect(planOf({ access: 'granted', at: now - GRANT_TRUST_MS }, true)).toBe('community')
  })

  it('takes it away whatever was picked or paid', () => {
    const paid = { billing: 'monthly' as const, startedAt: now, paidUntil: periodEnd(now, 'monthly') }
    expect(planOf({ access: 'revoked' })).toBe('community')
    expect(accessFor(paid, now, true, null, standing({ access: 'revoked' })).plan).toBe('community')
    expect(planOf({ suspended: true, access: 'granted' })).toBe('community')
  })

  it('follows the owner’s rules for both plans', () => {
    const settings = { ...DEFAULT_APP, openProfessional: false, community: ['cad' as const] }
    const access = accessFor(null, now, false, 'professional', standing({ settings }))
    expect(access).toMatchObject({ plan: 'community', mayPick: false, premium: { cad: true, council: false }, limits: { councilSeats: 3, simulationSeconds: 10 } })
  })

  it('reads answers it doesn’t trust', () => {
    expect(readStanding('x', now)).toBeNull()
    expect(readStanding({ role: 'king', access: 1, until: 'soon', settings: { community: ['cad', 'x'], notice: 5 } }, now)).toEqual(standing({ settings: { ...DEFAULT_APP, community: ['cad'] } }))
  })
})

describe('what the window may ask', () => {
  it('takes only the actions there are', () => {
    const act = (action: object): unknown => parseAdminAction({ action, password: 'x' })
    expect(act({ type: 'grant', id: USER, until: null, note: '', extra: 1 })).toEqual({ action: { type: 'grant', id: USER, until: null, note: '' }, password: 'x' })
    for (const bad of [{ type: 'delete', id: USER }, { type: 'grant', id: 'x', until: null, note: '' }, { type: 'grant', id: USER, until: 1.5, note: '' }, { type: 'grant', id: USER, until: null, note: 'x'.repeat(201) }, { type: 'role', id: USER, role: 'owner' }, { type: 'settings', settings: { ...DEFAULT_APP, blockedProviders: ['nobody'] } }, { type: 'settings', settings: {} }]) expect(() => act(bad)).toThrow(TypeError)
    expect(() => parseUserQuestion({ search: '', filter: 'toString', offset: 0 })).toThrow()
    expect(() => parseClaim({ code: 'x'.repeat(101), password: '' })).toThrow()
  })
})
