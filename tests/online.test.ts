import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProofs } from '../supabase/functions/jay/proofs'
import { openOnline, type Online, type Reply } from './onlineServer'

const PASSWORD = 'quiet marble lantern'
const NEXT = 'seven copper bridges'
let online: Online
let post: Online['post']

beforeAll(async () => {
  online = await openOnline('gateway secret')
  post = online.post
}, 60_000)
afterAll(() => online.db.close())
beforeEach(async () => {
  online.mails.length = 0
  await online.db.exec(`truncate private.accounts, private.sessions, private.tries, private.events, private.admin_log, private.owner_code cascade;
    update private.app set setup_at = null, settings = '{"openProfessional": true, "community": [], "blockedProviders": [], "blockedIntegrations": [], "notice": ""}'`)
})

const register = async (email: string, from: Parameters<Online['post']>[2] = {}): Promise<Record<string, unknown>> => {
  const reply = await post('register', { email, password: PASSWORD, remember: true }, from)
  expect(reply).toMatchObject({ status: 200, ok: true })
  return reply.value ?? {}
}
const signIn = (email: string, password = PASSWORD, from: Parameters<Online['post']>[2] = {}): Promise<Reply> => post('sign-in', { email, password, remember: true }, from)
const idOf = (entry: Record<string, unknown>): string => String((entry['account'] as { id: string }).id)
const events = async (): Promise<string[]> => (await online.db.query<{ type: string }>('select type from private.events order by id')).rows.map(({ type }) => type)
const owner = async (): Promise<Record<string, unknown>> => {
  const entry = await register('owner@example.com')
  expect(await post('claim', { code: await online.ownerCode() }, entry)).toMatchObject({ ok: true })
  return entry
}
const act = (who: Record<string, unknown>, action: string, input: object = {}): Promise<Reply> => post('admin', { action, input }, who)

describe('an online account', () => {
  it('is made, signed out of and signed in to, with an Argon2id hash as the only trace of the password', async () => {
    const entry = await register(' Someone@Example.com ')
    expect(entry).toMatchObject({ account: { email: 'someone@example.com', confirmed: false }, choice: null, mustSetPassword: false, standing: { role: null, kind: 'COMMUNITY' } })
    expect(entry['recovery']).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/)
    expect((await post('me', {}, entry)).value).toMatchObject({ account: { email: 'someone@example.com' }, hasPassword: true })
    expect((await post('sign-out', {}, entry)).ok).toBe(true)
    expect(await post('me', {}, entry)).toEqual({ status: 401, ok: false, error: 'session' })
    expect((await signIn('SOMEONE@example.com')).value).toMatchObject({ account: { id: idOf(entry) } })

    const stored = JSON.stringify([
      (await online.db.query("select password_hash, encode(recovery_hash, 'hex') r, * from private.accounts")).rows,
      (await online.db.query("select encode(hash, 'hex') h, * from private.sessions")).rows, (await online.db.query('select * from private.events')).rows, (await online.db.query("select encode(key, 'escape') k from private.tries")).rows
    ])
    expect(stored).toMatch(/\$argon2id\$v=19\$m=19456,t=3,p=1\$/)
    for (const secret of [PASSWORD, entry['token'], entry['recovery'], String(entry['recovery']).replaceAll('-', '')]) expect(stored).not.toContain(secret)
    expect(await events()).toEqual(['registered', 'signed-out', 'signed-in'])
  })

  it('refuses weak passwords, wrong addresses, a second account and nonsense', async () => {
    await register('a@example.com')
    const tries: [object, string][] = [
      [{ email: 'b@example.com', password: 'short' }, 'weak'], [{ email: 'b@example.com', password: 'password123456' }, 'weak'], [{ email: 'nobody', password: PASSWORD }, 'email'],
      [{ email: 'A@example.com', password: NEXT }, 'exists'], [{ email: 1, password: PASSWORD }, 'input'], [{ email: 'b@example.com', password: PASSWORD, recovery: 'mine' }, 'input']
    ]
    for (const [input, error] of tries) expect(await post('register', input)).toMatchObject({ ok: false, error })
    expect(await post('nonsense')).toMatchObject({ status: 404 })
    for (const route of ['constructor', 'toString', '__proto__']) expect(await post(route)).toMatchObject({ status: 404 })
    expect((await online.handle(new Request('https://x.y/jay/sign-in', { method: 'POST', body: '[1' }))).status).toBe(400)
    expect((await online.handle(new Request('https://x.y/jay/sign-in', { method: 'POST', body: JSON.stringify({ email: 'x'.repeat(50_000) }) }))).status).toBe(413)
    expect((await online.handle(new Request('https://x.y/functions/v1/jay/health'))).status).toBe(200)
  })

  it('works on several devices, each with its own session that can be ended', async () => {
    const laptop = await register('someone@example.com')
    const desk = (await signIn('someone@example.com', PASSWORD, { device: 'JAY on Windows', ip: '198.51.100.9' })).value ?? {}
    expect(desk['token']).not.toBe(laptop['token'])
    const list = (await post('sessions', {}, laptop)).value as unknown as { id: string; device: string; current: boolean }[]
    expect(list.map(({ device, current }) => [device, current])).toEqual(expect.arrayContaining([['JAY on Linux', true], ['JAY on Windows', false]]))
    const other = await register('other@example.com')
    const theirs = list.find(({ current }) => !current)?.id
    // Nobody ends a session of someone else.
    await post('session/end', { id: theirs }, other)
    expect((await post('me', {}, desk)).ok).toBe(true)
    await post('session/end', { id: theirs }, laptop)
    expect((await post('me', {}, desk)).error).toBe('session')
    expect((await post('me', {}, laptop)).ok).toBe(true)
    const again = (await signIn('someone@example.com')).value ?? {}
    await post('sign-out-all', {}, laptop)
    for (const session of [laptop, again]) expect((await post('me', {}, session)).error).toBe('session')
    expect((await online.db.query<{ detail: string }>("select detail from private.events where type = 'signed-in' order by id")).rows[0]?.detail).toBe('New device or place')
  })

  it('ends sessions by themselves: soon without “remember me”, after 30 quiet days with it, never later than 180 days', async () => {
    const kept = await register('someone@example.com')
    const short = (await post('sign-in', { email: 'someone@example.com', password: PASSWORD })).value ?? {}
    await online.pass(13 * 3600)
    expect((await post('me', {}, short)).error).toBe('session')
    for (let day = 0; day < 180; day += 29) {
      expect((await post('me', {}, kept)).ok, `day ${day}`).toBe(true)
      await online.pass(29 * 86_400)
    }
    expect((await post('me', {}, kept)).error).toBe('session')
    const strict = (await signIn('someone@example.com')).value ?? {}
    expect((await post('settings', { stayDays: 5 }, strict)).error).toBe('input')
    await post('settings', { stayDays: 1 }, strict)
    const day = (await signIn('someone@example.com')).value ?? {}
    await online.pass(90_000)
    expect((await post('me', {}, day)).error).toBe('session')
  })

  it('changes the password with the old one, and signs every other device out', async () => {
    const here = await register('someone@example.com')
    const there = (await signIn('someone@example.com')).value ?? {}
    expect((await post('password', { password: 'wrong', next: NEXT }, here)).error).toBe('password')
    expect((await post('password', { password: PASSWORD, next: 'short' }, here)).error).toBe('weak')
    expect((await post('password', { password: PASSWORD, next: NEXT }, here)).ok).toBe(true)
    expect([(await post('me', {}, here)).ok, (await post('me', {}, there)).error]).toEqual([true, 'session'])
    expect([(await signIn('someone@example.com')).error, (await signIn('someone@example.com', NEXT)).ok]).toEqual(['sign-in', true])
  })

  it('is deleted with everything in it, except the owner’s', async () => {
    const entry = await register('someone@example.com')
    await post('copy/push', { items: [{ kind: 'memories', id: 'm', base: 0, folder: null, data: {} }] }, entry)
    expect((await post('delete', { password: 'wrong' }, entry)).error).toBe('password')
    expect((await post('delete', { password: PASSWORD }, entry)).ok).toBe(true)
    expect((await online.db.query('select 1 from public.library_items')).rows).toEqual([])
    expect((await signIn('someone@example.com')).error).toBe('sign-in')
    expect((await post('delete', { password: PASSWORD }, await owner())).error).toBe('owner')
  })
})

describe('guessing', () => {
  it('is paused after five wrong passwords, for longer each time, and answers the same without an account', async () => {
    await register('someone@example.com')
    for (const email of ['someone@example.com', 'nobody@example.com']) {
      for (let count = 0; count < 5; count++) expect(await signIn(email, 'wrong')).toMatchObject({ status: 401, error: 'sign-in' })
      expect(await signIn(email, PASSWORD)).toMatchObject({ status: 429, error: 'wait', wait: 30 })
    }
    await online.pass(31)
    expect((await signIn('someone@example.com', 'wrong')).error).toBe('sign-in')
    expect(await signIn('someone@example.com')).toMatchObject({ error: 'wait', wait: 60 })
    // Someone at another place isn't held up by that.
    expect((await signIn('someone@example.com', PASSWORD, { ip: '198.51.100.9' })).ok).toBe(true)
    await online.pass(61)
    expect((await signIn('someone@example.com')).ok).toBe(true)
  })

  it('doesn’t get further by asking many times at once', async () => {
    await register('someone@example.com')
    const replies = await Promise.all(Array.from({ length: 12 }, () => signIn('someone@example.com', 'wrong')))
    expect(replies.filter(({ error }) => error === 'sign-in')).toHaveLength(5)
  })

  it('is stopped per network over many accounts, and per account over many networks', async () => {
    const count = (key: string, tries: number): Promise<unknown> => online.db.query("update private.tries set count = $2 where key = sha256(convert_to($1, 'UTF8'))", [key, tries])
    expect((await signIn('u1@example.com', 'x', { ip: '2001:db8:1:2::1' })).error).toBe('sign-in')
    await count('net|password|2001:db8:1:2', 39)
    expect((await signIn('u2@example.com', 'x', { ip: '2001:db8:1:2::1' })).error).toBe('sign-in')
    expect((await signIn('fresh@example.com', 'x', { ip: '2001:db8:1:2:ffff::9' })).error).toBe('wait')
    expect((await signIn('fresh@example.com', 'x', { ip: '2001:db8:1:3::1' })).error).toBe('sign-in')
    await register('someone@example.com')
    for (let place = 0; place < 3; place++) await signIn('someone@example.com', 'x', { ip: `198.51.${place}.1` })
    await count('password|someone@example.com', 99)
    expect((await signIn('someone@example.com', 'x', { ip: '192.0.2.100' })).error).toBe('sign-in')
    expect((await signIn('someone@example.com', 'x', { ip: '192.0.2.200' })).error).toBe('wait')
  })

  it('believes an address only from JAY’s own gateway', async () => {
    const wrong = (client: string, key?: string): Promise<Reply> => signIn('someone@example.com', 'x', { headers: { 'x-jay-client': client, ...(key ? { 'x-jay-gateway': key } : {}) } })
    for (let count = 0; count < 6; count++) await wrong('192.0.2.1', 'gateway secret')
    expect((await wrong('192.0.2.1', 'gateway secret')).error).toBe('wait')
    expect((await wrong('192.0.2.2', 'gateway secret')).error).toBe('sign-in')
    // Making up addresses still counts for the place it really comes from.
    await online.db.exec("update private.tries set count = 799, until = null where key = sha256(convert_to('net|password|all|203.0.113.7', 'UTF8'))")
    await wrong('10.0.0.1', 'made up')
    await online.db.exec("update private.tries set count = 799, until = null where key = sha256(convert_to('net|password|all|203.0.113.7', 'UTF8'))")
    await wrong('10.0.0.2')
    expect((await wrong('10.0.0.3')).error).toBe('wait')
  })

  it('limits new accounts and emails', async () => {
    for (let count = 0; count < 10; count++) await register(`u${count}@example.com`)
    expect((await post('register', { email: 'more@example.com', password: PASSWORD })).error).toBe('wait')
    const ask = (): Promise<Reply> => post('email/start', { email: 'u1@example.com', back: 'http://127.0.0.1:1/', challenge: 'c'.repeat(43) })
    for (let count = 0; count < 4; count++) expect((await ask()).ok).toBe(true)
    expect((await ask()).error).toBe('wait')
  })
})

describe('a forgotten password', () => {
  it('comes back with the recovery code, once, and ends every session', async () => {
    const entry = await register('someone@example.com')
    const code = String(entry['recovery'])
    expect((await post('recover', { email: 'someone@example.com', code: 'AAAA', password: NEXT })).error).toBe('code')
    expect((await post('recover', { email: 'other@example.com', code, password: NEXT })).error).toBe('code')
    expect((await post('recover', { email: 'someone@example.com', code, password: 'weak' })).error).toBe('weak')
    const [first, second] = await Promise.all([1, 2].map(() => post('recover', { email: 'someone@example.com', code: code.toLowerCase().replaceAll('-', ' '), password: NEXT })))
    expect([first?.ok, second?.ok].filter(Boolean)).toHaveLength(1)
    const won = first?.ok ? first : second
    expect(won?.value?.['recovery']).not.toBe(code)
    expect((await post('me', {}, entry)).error).toBe('session')
    expect((await signIn('someone@example.com', NEXT)).ok).toBe(true)
    // After a renewal only the new one counts.
    const renewed = (await post('recovery-code', { password: NEXT }, won?.value ?? {})).value?.['recovery']
    expect((await post('recover', { email: 'someone@example.com', code: won?.value?.['recovery'], password: PASSWORD })).error).toBe('code')
    expect((await post('recover', { email: 'someone@example.com', code: renewed, password: PASSWORD })).ok).toBe(true)
  })

  it('comes back with a link in an email, without saying who has an account', async () => {
    await register('someone@example.com')
    const ask = { back: 'http://127.0.0.1:47823/signed-in', challenge: 'c'.repeat(43) }
    expect(await post('email/start', { email: 'nobody@example.com', ...ask })).toEqual(await post('email/start', { email: 'someone@example.com', ...ask }))
    expect(online.mails).toEqual([{ email: 'someone@example.com', ...ask }])
    expect((await post('email/finish', { code: 'wrong', verifier: 'v', forgot: true })).error).toBe('proof')
    online.proofs.set('link', { id: '00000000-0000-4000-8000-000000000001', email: 'someone@example.com' })
    const back = (await post('email/finish', { code: 'link', verifier: 'v', forgot: true })).value ?? {}
    expect(back).toMatchObject({ mustSetPassword: true, account: { confirmed: true } })
    expect((await post('password', { password: '', next: NEXT }, back)).ok).toBe(true)
    // That worked once. From now on it takes the password again.
    expect((await post('password', { password: '', next: PASSWORD }, back)).error).toBe('password')
    expect((await signIn('someone@example.com', NEXT)).ok).toBe(true)
  })

  it('takes an address back from someone who only typed it', async () => {
    const thief = await register('victim@example.com')
    online.proofs.set('link', { id: '00000000-0000-4000-8000-000000000001', email: 'victim@example.com' })
    const real = (await post('email/finish', { code: 'link', verifier: 'v' })).value ?? {}
    expect(real).toMatchObject({ account: { id: idOf(thief), confirmed: true } })
    expect((await post('me', {}, thief)).error).toBe('session')
    expect((await signIn('victim@example.com')).error).toBe('sign-in')
    expect((await post('recover', { email: 'victim@example.com', code: thief['recovery'], password: NEXT })).error).toBe('code')
  })

  it('only confirms the address for someone who is signed in, and keeps their password', async () => {
    const entry = await register('someone@example.com')
    online.proofs.set('link', { id: '00000000-0000-4000-8000-000000000001', email: 'someone@example.com' })
    expect((await post('email/finish', { code: 'link', verifier: 'v' }, entry)).value).toEqual({ confirmed: true })
    expect((await post('me', {}, entry)).value).toMatchObject({ account: { confirmed: true } })
    expect((await signIn('someone@example.com')).ok).toBe(true)
  })

  it('trusts Supabase only about addresses it confirmed itself, and never a password there', async () => {
    const pass = (method: string): string => `x.${btoa(JSON.stringify({ amr: [{ method, timestamp: 1 }] }))}.y`
    const user = { id: 'u', email: 'a@example.com', email_confirmed_at: '2027-01-01' }
    const finish = (status: number, body: object): Promise<unknown> => createProofs('https://p.example', 'k', vi.fn(async () => new Response(JSON.stringify(body), { status }))).finish('c', 'v')
    expect(await finish(200, { access_token: pass('otp'), user })).toEqual({ id: 'u', email: 'a@example.com' })
    expect(await finish(200, { access_token: pass('password'), user })).toBeNull()
    expect(await finish(200, { access_token: pass('oauth'), user: { ...user, email_confirmed_at: null } })).toBeNull()
    expect(await finish(400, {})).toBeNull()
    await expect(finish(503, {})).rejects.toThrow('HTTP 503')
  })
})

describe('the cloud copy', () => {
  const item = (id: string, base = 0, data: unknown = { id }): object => ({ kind: 'memories', id, base, folder: null, data })
  it('keeps accounts apart, and refuses what is based on an old version', async () => {
    const [a, b] = [await register('a@example.com'), await register('b@example.com')]
    const [first] = (await post('copy/push', { items: [item('m', 0, { text: 'a \\u0000 b 🤖' })] }, a)).value as unknown as { revision: number }[]
    expect((await post('copy/pull', { after: 0 }, a)).value).toEqual([{ kind: 'memories', id: 'm', revision: first?.revision, folder: null, data: { text: 'a \\u0000 b 🤖' } }])
    expect((await post('copy/pull', { after: 0 }, b)).value).toEqual([])
    expect((await post('copy/pull', { after: 0 })).error).toBe('session')
    expect((await post('copy/push', { items: [item('m')] }, a)).value).toMatchObject([{ accepted: false, revision: first?.revision }])
    expect((await post('copy/push', { items: [item('m', first?.revision, null)] }, a)).value).toMatchObject([{ accepted: true }])
    await post('copy/erase', {}, b)
    expect((await post('copy/pull', { after: first?.revision }, a)).value).toMatchObject([{ data: null }])
    expect((await post('copy/push', { items: [{ ...item('x'), kind: 'keys' }] }, a)).error).toBe('input')
  })

  it('comes in portions, and never stops at a large one', async () => {
    const entry = await register('a@example.com')
    const large = { text: 'x'.repeat(3_000_000) }
    for (const id of ['1', '2', '3']) expect((await post('copy/push', { items: [item(id, 0, large)] }, entry)).ok).toBe(true)
    let after = 0
    const seen: string[] = []
    for (;;) {
      const rows = (await post('copy/pull', { after }, entry)).value as unknown as { id: string; revision: number }[]
      if (rows.length === 0) break
      seen.push(...rows.map(({ id }) => id))
      after = rows.at(-1)?.revision ?? 0
    }
    expect(seen).toEqual(['1', '2', '3'])
  })
})

describe('roles', () => {
  it('come from the server: owner with a code, Professional from an administrator, Community otherwise', async () => {
    const boss = await owner()
    const user = await register('user@example.com')
    const kind = async (who: Record<string, unknown>): Promise<unknown> => ((await post('me', {}, who)).value?.['standing'] as { kind: string }).kind
    expect([await kind(boss), await kind(user)]).toEqual(['ADMIN', 'COMMUNITY'])
    expect((await act(boss, 'grant', { id: idOf(user), note: 'Friend' })).ok).toBe(true)
    expect(await kind(user)).toBe('PROFESSIONAL')
    await act(boss, 'revoke', { id: idOf(user) })
    // What someone picks doesn't bring back what was taken away.
    await post('choice', { plan: 'professional', billing: 'monthly', at: 1 }, user)
    expect(await kind(user)).toBe('COMMUNITY')
    await act(boss, 'reset', { id: idOf(user) })
    expect(await kind(user)).toBe('PROFESSIONAL')
    await act(boss, 'settings', { openProfessional: false, community: [], blockedProviders: [], blockedIntegrations: [], notice: '' })
    expect(await kind(user)).toBe('COMMUNITY')
    await online.db.query("insert into private.subscriptions (account, billing, started_at, paid_until) values ($1, 'monthly', now(), now() + interval '1 month')", [idOf(user)])
    expect(await kind(user)).toBe('PROFESSIONAL')
  })

  it('can’t be given to oneself in any way', async () => {
    await owner()
    const user = await register('user@example.com')
    for (const action of ['overview', 'users', 'log', 'security', 'status', 'grant', 'role', 'delete', 'sign-out', 'settings', 'nonsense']) expect(await act(user, action, { id: idOf(user), role: 'admin' })).toMatchObject({ status: 403, error: 'not-allowed' })
    for (const input of [{ plan: 'owner', billing: 'monthly', at: 1 }, { role: 'owner' }]) expect((await post('choice', input, user)).error).toBe('input')
    await post('settings', { stayDays: 7, role: 'owner', plan: { plan: 'professional' } }, user)
    await post('register', { email: 'x@example.com', password: PASSWORD, role: 'owner', standing: { role: 'owner' } })
    expect((await online.db.query("select count(*)::int n from private.members where role is not null")).rows).toEqual([{ n: 1 }])
    expect((await post('claim', { code: 'AAAA-BBBB' }, user)).error).toBe('code')
  })

  it('let an administrator look after accounts, with the password entered a moment ago', async () => {
    const boss = await owner()
    const user = await register('user@example.com')
    await online.pass(400)
    expect((await act(boss, 'suspend', { id: idOf(user) })).error).toBe('password')
    expect((await post('prove', { password: 'wrong' }, boss)).error).toBe('password')
    await post('prove', { password: PASSWORD }, boss)
    await act(boss, 'sign-out', { id: idOf(user) })
    expect((await post('me', {}, user)).error).toBe('session')
    const again = (await signIn('user@example.com')).value ?? {}
    // Nobody showed yet that this address is theirs.
    expect((await act(boss, 'role', { id: idOf(user), role: 'admin' })).error).toBe('unconfirmed')
    await act(boss, 'suspend', { id: idOf(user) })
    expect((await post('copy/push', { items: [{ kind: 'memories', id: 'x', base: 0, folder: null, data: {} }] }, again)).error).toBe('suspended')
    expect((await act(boss, 'status')).value).toMatchObject({ sessions: 2, signIns: 3, failures: 1, version: expect.any(String) as string })
    const log = (await act(boss, 'security')).value as unknown as { type: string; email: string; network: string }[]
    expect(log.some(({ type, email, network }) => type === 'sign-in-failed' && email === 'owner@example.com' && network === '203.0')).toBe(true)
    expect((await act(boss, 'delete', { id: idOf(user) })).ok).toBe(true)
    expect((await post('me', {}, again)).error).toBe('session')
    expect((await act(boss, 'delete', { id: idOf(boss) })).error).toBe('owner')
    expect((await act(boss, 'users')).value).toMatchObject({ total: 1, users: [{ sessions: 1, plan: 'PROFESSIONAL' }] })
  })
})

describe('the database itself', () => {
  it('answers nobody but the service', async () => {
    await register('someone@example.com')
    for (const role of ['anon', 'authenticated']) {
      for (const sql of ['select * from public.library_items', 'select * from private.accounts', 'select * from private.sessions', 'select * from private.tries', 'select * from private.subscriptions', 'select * from private.events', "select private.standing_of('00000000-0000-4000-8000-000000000001')", "select private.administer('00000000-0000-4000-8000-000000000001', true, 'users')", "select private.take('x', 1, '1 s', '1 s', '1 s')"]) {
        await expect(online.db.transaction(async (tx) => { await tx.exec(`set local role ${role}`); await tx.query(sql) }), sql).rejects.toThrow(/permission denied/)
      }
    }
    expect((await online.db.query("select proname from pg_proc p join pg_namespace n on n.oid = pronamespace where nspname = 'public'")).rows).toEqual([])
  })
})
