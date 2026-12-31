import { isBilling, isSold, PLAN_IDS, TEAM_NAME_MAX, TEAM_SEATS } from './plans.ts'
import type { Proofs } from './proofs.ts'
import { cleanEmail, EMAIL_MAX, isEmail, PASSWORD, passwordProblem } from './rules.ts'
import { checkPassword, fingerprint, hashPassword, newCode, newToken, readCode } from './secrets.ts'
import { SellerError, type Seller, type SellerSetup } from './seller.ts'

/**
 * JAY's online accounts. Computers and the web page's gateway come here with a token, and nothing else in JAY reaches
 * the database. It is plain `Request` in, `Response` out, so the tests run it with a Postgres of their own.
 */

export const VERSION = '0.6.0'

export interface Sql {
  /** Values as parameters only. */
  query: <T>(text: string, values?: readonly (string | number | boolean | null)[]) => Promise<T[]>
}
export interface Dependencies {
  sql: Sql
  proofs: Proofs
  /** Shared with the web page's gateway, which then may say from which address someone comes. */
  gatewayKey: string | null
  /** Takes the payments. Null while its key isn't set. */
  seller?: Seller | null
  /** Where this service is, for whoever comes back from paying. */
  home?: string
  /** Goes on after the answer. */
  later: (work: Promise<unknown>) => void
}

/** Codes that the apps turn into sentences, see `src/shared/online.ts`. */
class Refusal extends Error {
  constructor(readonly code: string, readonly status = 400, readonly wait: number | null = null) {
    super(code)
  }
}

type Input = Record<string, unknown>
interface Origin {
  /** For counting tries. */
  address: string
  /** What the log keeps: enough to see that it was somewhere else, not who it was. */
  network: string
  device: string
  /** Everyone who comes through a gateway that didn't show its key shares this one. */
  shared: string | null
}
interface Session {
  id: string
  account: string
  email: string
  hash: string | null
  confirmed: boolean
  /** Seconds since the password was entered here, or null. */
  proved: number | null
  mailed: number | null
  origin: Origin
}

/** Where Stripe's pages lead back to. Supabase shows no web pages here, so it is plain words. */
const FAREWELLS: Record<string, string> = {
  paid: 'Thank you! Your payment went through. You can close this page and go back to JAY, which opens your plan in a moment.',
  managed: 'You can close this page and go back to JAY.'
}
const FRESH_SECONDS = 300
const MAILED_SECONDS = 15 * 60
const DAYS = [1, 7, 30]
const SMALL = 40_000
const LARGE = 12_000_000
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const isRecord = (value: unknown): value is Input => typeof value === 'object' && value !== null && !Array.isArray(value)
function text(input: Input, name: string, most: number): string {
  const value = input[name]
  if (typeof value !== 'string' || value.length > most) throw new Refusal('input')
  return value
}
const password = (input: Input, name = 'password'): string => text(input, name, PASSWORD.max * 4)
function address(input: Input): string {
  const email = cleanEmail(text(input, 'email', EMAIL_MAX))
  if (!isEmail(email)) throw new Refusal('email')
  return email
}
function id(input: Input): string {
  const value = text(input, 'id', 36)
  if (!ID.test(value)) throw new Refusal('input')
  return value
}
/** A code the person's own computer made, so that one code opens both, or a new one. */
function recoveryCode(value: unknown): string {
  if (value === undefined) return newCode()
  const code = typeof value === 'string' && value.length <= 100 ? readCode(value) : null
  if (!code) throw new Refusal('input')
  return code.replace(/.{4}(?=.)/g, '$&-')
}
/** A code for a team, which must never open an account. */
const invitePrint = async (code: string): Promise<string> => fingerprint(`team ${readCode(code) ?? ''}`)
const codePrint = async (code: string): Promise<string> => fingerprint(`recovery ${readCode(code) ?? ''}`)

function networkOf(ip: string): { address: string; network: string } {
  if (!ip.includes(':')) return { address: ip, network: ip.split('.').slice(0, 2).join('.') }
  // One home has a whole /64 of these.
  const [front = '', back = ''] = ip.split('::')
  const head = front.split(':').filter((part) => part)
  const tail = back.split(':').filter((part) => part)
  const parts = ip.includes('::') ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head
  return { address: parts.slice(0, 4).join(':'), network: parts.slice(0, 2).join(':') }
}

export function createService({ sql, proofs, gatewayKey, seller = null, home = '', later }: Dependencies): (request: Request) => Promise<Response> {
  const one = async <T>(query: string, values: readonly (string | number | boolean | null)[] = []): Promise<T | null> => (await sql.query<T>(query, values))[0] ?? null
  const value = async <T>(query: string, values: readonly (string | number | boolean | null)[] = []): Promise<T | null> => (await one<{ value: T }>(query, values))?.value ?? null

  const note = async (type: string, account: string | null, origin: Origin, detail = ''): Promise<void> => {
    await sql.query('insert into private.events (type, account, detail, device, network) values ($1, $2::uuid, $3, $4, $5)', [type, account, detail.slice(0, 200), origin.device, origin.network])
  }

  async function originOf(request: Request): Promise<Origin> {
    // Cloudflare writes the first and refuses a visitor who does. Of the other, only the last entry isn't the visitor's own.
    const ip = (request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',').at(-1) ?? '').trim().slice(0, 45)
    const claimed = (request.headers.get('x-jay-client') ?? '').trim().slice(0, 45)
    const key = request.headers.get('x-jay-gateway')
    const device = (request.headers.get('x-jay-device') ?? '').replace(/[^\w .,()-]/g, '').slice(0, 80)
    const isKnown = gatewayKey !== null && key !== null && (await fingerprint(key)) === (await fingerprint(gatewayKey))
    const from = networkOf(claimed && isKnown ? claimed : ip)
    return { ...from, address: claimed && !isKnown ? `${from.address} ${networkOf(claimed).address}` : from.address, shared: claimed && !isKnown ? from.address : null, device }
  }

  interface Limit {
    name: string
    free: number
    /** In seconds: until the count starts anew, the first wait, the longest wait. */
    times: [number, number, number]
  }
  /** Counted before anything is checked. */
  const take = async (limits: readonly Limit[]): Promise<void> => {
    let wait = 0
    for (const { name, free, times } of limits) {
      wait = Math.max(wait, (await value<number>("select private.take($1, $2::int, $3::int * interval '1 second', $4::int * interval '1 second', $5::int * interval '1 second') as value", [name, free, ...times])) ?? 0)
      if (wait > 0) break
    }
    if (wait > 0) throw new Refusal('wait', 429, wait)
  }
  const giveBack = async (limits: readonly Limit[]): Promise<void> => {
    // Those of a whole network only lose this one, or an attacker with an account of their own could wipe them.
    for (const { name } of limits) await sql.query('select private.give_back($1, $2)', [name, !name.startsWith('net')])
  }
  const HOUR = 3600
  const perNetwork = (what: string, free: number, { address: from, shared }: Origin): Limit[] => [
    { name: `net|${what}|${from}`, free, times: [HOUR, 60, HOUR] },
    ...(shared === null ? [] : [{ name: `net|${what}|all|${shared}`, free: free * 20, times: [HOUR, 60, 600] } satisfies Limit])
  ]
  /** Five free tries from one place. The second limit stops many places at once, late enough that nobody is locked out for fun. */
  const guesses = (email: string, origin: Origin): Limit[] => [
    ...perNetwork('password', 40, origin),
    { name: `password|${email}|${origin.address}`, free: 5, times: [24 * HOUR, 30, 900] },
    { name: `password|${email}`, free: 100, times: [24 * HOUR, 60, 900] }
  ]

  const standing = (account: string): Promise<unknown> => value('select private.standing_of($1::uuid) as value', [account])

  const customerOf = (account: string): Promise<string | null> => value('select customer as value from private.accounts where id = $1::uuid', [account])
  const isPaying = async (account: string): Promise<boolean> => (await one('select 1 as x from private.subscriptions where account = $1::uuid', [account])) !== null
  /** Asks Stripe itself, so it doesn't matter in which order its messages come, or whether one was lost. */
  const settle = async (shop: Seller, customer: string): Promise<boolean> => {
    const all = await shop.subscriptions(customer)
    const running = all.filter(({ state }) => state !== 'over').slice(0, 1)
    for (const { reference, plan, billing, startedAt, paidUntil, state } of [...all.filter(({ state }) => state === 'over'), ...running]) {
      await sql.query('select private.record_payment($1, $2, $3, $4, to_timestamp($5::float8), to_timestamp($6::float8), $7)', [customer, reference, plan, billing, startedAt, paidUntil, state])
    }
    return running.length > 0
  }
  /** For someone who may buy at the moment. */
  const shopFor = async (session: Session): Promise<{ shop: Seller; setup: SellerSetup }> => {
    const row = await one<{ state: string | null; config: SellerSetup; role: string | null; closed: boolean }>(
      `select s.state, s.config, m.role, m.suspended_at is not null or coalesce(m.access = 'revoked', false) as closed
       from private.seller s left join private.members m on m.user_id = $1::uuid`, [session.account])
    if (row?.closed) throw new Refusal('no-buying', 403)
    if (!seller || !row?.state || row.config.mode !== seller.mode || (row.state === 'test' && !row.role)) throw new Refusal('not-selling')
    return { shop: seller, setup: row.config }
  }

  interface Entry {
    account: string
    origin: Origin
    remember: boolean
    by: 'password' | 'mail'
  }
  const enter = async ({ account, origin, remember, by }: Entry): Promise<object> => {
    const token = newToken()
    const row = await one<{ email: string; confirmed: boolean; settings: Input; has_password: boolean }>(
      `with known as (update private.accounts set last_sign_in_at = now() where id = $1::uuid returning *),
       made as (insert into private.sessions (account, hash, device, idle, expires_at, ends_at, proved_at, mailed_at)
         select id, decode($2, 'hex'), $3, days * interval '1 day', now() + days * interval '1 day', now() + case when $4::boolean then interval '180 days' else interval '1 day' end,
           case when $5::text = 'password' then now() end, case when $5::text = 'mail' then now() end
         from (select id, case when $4::boolean then coalesce((settings ->> 'stayDays')::int, 30) else 0.5 end as days from known) k)
       select email, confirmed_at is not null as confirmed, settings, password_hash is not null as has_password from known`,
      [account, await fingerprint(token), origin.device, remember, by]
    )
    if (!row) throw new Refusal('gone')
    // Now and then, so that nothing old piles up.
    if (Math.random() < 0.02) {
      later(sql.query("with a as (delete from private.sessions where least(expires_at, ends_at) < now()), b as (delete from private.tries where at < now() - interval '2 days'), c as (delete from private.events where at < now() - interval '180 days') select 1"))
    }
    return { token, account: { id: account, email: row.email, confirmed: row.confirmed }, choice: row.settings['plan'] ?? null, mustSetPassword: by === 'mail' || !row.has_password, standing: await standing(account) }
  }

  const sessionOf = async (request: Request, origin: Origin): Promise<Session | null> => {
    const token = /^Bearer ([\w-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token) return null
    const row = await one<{ id: string; account: string; email: string; hash: string | null; confirmed: boolean; proved: number | null; mailed: number | null; idle_for: number }>(
      `select s.id, s.account, a.email, a.password_hash as hash, a.confirmed_at is not null as confirmed,
         extract(epoch from now() - s.proved_at)::float8 as proved, extract(epoch from now() - s.mailed_at)::float8 as mailed, extract(epoch from now() - s.seen_at)::float8 as idle_for
       from private.sessions s join private.accounts a on a.id = s.account
       where s.hash = decode($1, 'hex') and s.expires_at > now() and s.ends_at > now()`, [await fingerprint(token)]
    )
    if (!row) return null
    if (row.idle_for > 300) await sql.query('update private.sessions set seen_at = now(), expires_at = least(ends_at, now() + idle) where id = $1::uuid', [row.id])
    return { ...row, origin }
  }

  /** The password once more, from someone who is signed in. */
  const confirm = async (session: Session, given: string): Promise<void> => {
    if (!session.hash) throw new Refusal('no-password')
    const limits = guesses(session.email, session.origin)
    await take(limits)
    if (!(await checkPassword(given, session.hash))) {
      await note('sign-in-failed', session.account, session.origin, 'When asked to confirm')
      throw new Refusal('password', 403)
    }
    await giveBack(limits)
  }
  const goodPassword = (given: string, email: string): string => {
    if (passwordProblem(given, email)) throw new Refusal('weak')
    return given
  }

  const open: Record<string, (input: Input, origin: Origin, request: Request) => Promise<unknown>> = {
    async register(input, origin) {
      const email = address(input)
      const given = goodPassword(password(input), email)
      const code = recoveryCode(input['recovery'])
      await take(perNetwork('register', 10, origin))
      const made = await one<{ id: string }>("insert into private.accounts (email, password_hash, recovery_hash) values ($1, $2, decode($3, 'hex')) on conflict do nothing returning id", [email, await hashPassword(given), await codePrint(code)])
      if (!made) throw new Refusal('exists', 409)
      await note('registered', made.id, origin)
      return { ...(await enter({ account: made.id, origin, remember: input['remember'] === true, by: 'password' })), recovery: code }
    },

    async 'sign-in'(input, origin) {
      const email = address(input)
      const given = password(input)
      const limits = guesses(email, origin)
      await take(limits)
      const known = await one<{ id: string; hash: string | null }>('select id, password_hash as hash from private.accounts where email = $1', [email])
      if (!(await checkPassword(given, known?.hash ?? null)) || !known) {
        await note('sign-in-failed', known?.id ?? null, origin)
        throw new Refusal('sign-in', 401)
      }
      await giveBack(limits)
      const isNew = origin.device !== '' && !(await one('select 1 from private.events where account = $1::uuid and device = $2 and network = $3 limit 1', [known.id, origin.device, origin.network]))
      await note('signed-in', known.id, origin, isNew ? 'New device or place' : '')
      return enter({ account: known.id, origin, remember: input['remember'] === true, by: 'password' })
    },

    async recover(input, origin) {
      const email = address(input)
      const code = readCode(text(input, 'code', 100))
      const given = goodPassword(password(input), email)
      const next = recoveryCode(input['next'])
      const limits = perNetwork('code', 20, origin)
      await take(limits)
      // One statement, so a code can't be used twice.
      const done = code && (await one<{ id: string }>(
        "update private.accounts set password_hash = $3, recovery_hash = decode($4, 'hex') where email = $1 and recovery_hash = decode($2, 'hex') returning id",
        [email, await codePrint(code), await hashPassword(given), await codePrint(next)]
      ))
      if (!done) {
        await note('recovery-failed', (await one<{ id: string }>('select id from private.accounts where email = $1', [email]))?.id ?? null, origin)
        throw new Refusal('code', 401)
      }
      await giveBack([...limits, ...guesses(email, origin).slice(-2)])
      await sql.query('delete from private.sessions where account = $1::uuid', [done.id])
      await note('recovered', done.id, origin, 'With the recovery code')
      return { ...(await enter({ account: done.id, origin, remember: input['remember'] === true, by: 'password' })), recovery: next }
    },

    /** Always the same answer, or it would tell which addresses have an account. */
    async 'email/start'(input, origin) {
      const email = address(input)
      const back = text(input, 'back', 300)
      const challenge = text(input, 'challenge', 43)
      if (!/^https?:\/\//.test(back) || !/^[\w-]{43}$/.test(challenge)) throw new Refusal('input')
      await take([...perNetwork('mail', 10, origin), { name: `mail|${email}`, free: 4, times: [HOUR, 600, HOUR] }])
      const known = await one<{ id: string }>('select id from private.accounts where email = $1', [email])
      if (known) {
        await note('mail-asked', known.id, origin)
        later(proofs.send(email, back, challenge).catch((error: unknown) => note('mail-failed', known.id, origin, error instanceof Error ? error.message : '')))
      }
      return {}
    },

    /** Whoever comes back from an email, Google or Apple. All three only show whose address it is. */
    async 'email/finish'(input, origin, request) {
      const code = text(input, 'code', 1000)
      const verifier = text(input, 'verifier', 128)
      await take(perNetwork('proof', 20, origin))
      const proof = await proofs.finish(code, verifier)
      if (!proof) throw new Refusal('proof', 401)
      // Supabase needs no record of them.
      await sql.query('delete from auth.users where id = $1::uuid', [proof.id])
      const email = cleanEmail(proof.email)
      if (!isEmail(email)) throw new Refusal('email')
      const known = await one<{ id: string; confirmed: boolean }>('select id, confirmed_at is not null as confirmed from private.accounts where email = $1', [email])
      const current = await sessionOf(request, origin)
      let account = known?.id
      if (!account) {
        account = (await one<{ id: string }>('insert into private.accounts (email, confirmed_at) values ($1, now()) on conflict (email) do update set email = excluded.email returning id', [email]))?.id
        if (!account) throw new Refusal('gone')
        await note('registered', account, origin, 'With Google, Apple or an email')
      } else if (!known?.confirmed) {
        if (current?.account === account) await sql.query('update private.accounts set confirmed_at = now() where id = $1::uuid', [account])
        else {
          // Someone typed this address without showing that it is theirs. Their password and sign-ins must not stay.
          await sql.query("with gone as (delete from private.sessions where account = $1::uuid) update private.accounts set confirmed_at = now(), password_hash = null, recovery_hash = null where id = $1::uuid", [account])
        }
        await note('confirmed', account, origin)
      }
      if (current?.account === account) return { confirmed: true }
      await note('signed-in', account, origin, 'With a link, Google or Apple')
      const entry = await enter({ account, origin, remember: input['remember'] === true, by: 'mail' })
      // Google and Apple are a way to sign in, not a forgotten password.
      return input['forgot'] === true ? entry : { ...entry, mustSetPassword: false }
    }
  }

  const signedIn: Record<string, (session: Session, input: Input) => Promise<unknown>> = {
    async me({ account, email, confirmed, hash, id: session }) {
      const row = await one<{ settings: Input; customer: string | null; late: boolean }>(
        'select a.settings, a.customer, s.paid_until < now() as late from private.accounts a left join private.subscriptions s on s.account = a.id where a.id = $1::uuid', [account])
      // A renewal nobody told us about. The next answer has it.
      if (seller && row?.late && row.customer) later(settle(seller, row.customer).catch(() => undefined))
      return { account: { id: account, email, confirmed }, session, hasPassword: hash !== null, choice: row?.settings['plan'] ?? null, stayDays: row?.settings['stayDays'] ?? 30, standing: await standing(account) }
    },
    async 'sign-out'(session) {
      await sql.query('delete from private.sessions where id = $1::uuid', [session.id])
      await note('signed-out', session.account, session.origin)
      return {}
    },
    async 'sign-out-all'(session) {
      await sql.query('delete from private.sessions where account = $1::uuid', [session.account])
      await note('signed-out-all', session.account, session.origin)
      return {}
    },
    sessions: async (session) =>
      sql.query(
        `select id, device, id = $2::uuid as current, private.millis(created_at)::float8 as "createdAt", private.millis(seen_at)::float8 as "seenAt", private.millis(least(expires_at, ends_at))::float8 as "until"
         from private.sessions where account = $1::uuid and expires_at > now() and ends_at > now() order by seen_at desc limit 100`, [session.account, session.id]
      ),
    async 'session/end'(session, input) {
      const ended = await one('delete from private.sessions where id = $1::uuid and account = $2::uuid returning 1 as x', [id(input), session.account])
      if (ended) await note('session-ended', session.account, session.origin)
      return {}
    },
    activity: async (session) =>
      sql.query('select id::float8 as id, private.millis(at)::float8 as at, type, detail, device, network from private.events where account = $1::uuid order by events.id desc limit 50', [session.account]),
    async prove(session, input) {
      await confirm(session, password(input))
      await sql.query('update private.sessions set proved_at = now() where id = $1::uuid', [session.id])
      return {}
    },
    async password(session, input) {
      const next = goodPassword(password(input, 'next'), session.email)
      // A link in an email stands in for the old password, for a quarter of an hour.
      const isMailed = session.mailed !== null && session.mailed < MAILED_SECONDS
      if (!isMailed) await confirm(session, password(input))
      await sql.query('update private.accounts set password_hash = $2 where id = $1::uuid', [session.account, await hashPassword(next)])
      await sql.query("with others as (delete from private.sessions where account = $1::uuid and id <> $2::uuid) update private.sessions set proved_at = now(), mailed_at = null where id = $2::uuid", [session.account, session.id])
      await note(isMailed ? 'recovered' : 'password-changed', session.account, session.origin, isMailed ? 'With a link in an email' : '')
      return {}
    },
    async 'recovery-code'(session, input) {
      await confirm(session, password(input))
      const code = newCode()
      await sql.query("update private.accounts set recovery_hash = decode($2, 'hex') where id = $1::uuid", [session.account, await codePrint(code)])
      await note('code-renewed', session.account, session.origin)
      return { recovery: code }
    },
    async choice(session, input) {
      const { plan, billing, at } = input
      // A pick is only a wish. While free picks are off, it opens nothing.
      if (!(plan === 'community' || isSold(plan)) || !isBilling(billing) || typeof at !== 'number' || !Number.isSafeInteger(at)) throw new Refusal('input')
      await sql.query("update private.accounts set settings = jsonb_set(settings, '{plan}', $2::text::jsonb) where id = $1::uuid", [session.account, JSON.stringify({ plan, billing, at })])
      return {}
    },
    async settings(session, input) {
      const days = DAYS.find((choice) => choice === input['stayDays'])
      if (!days) throw new Refusal('input')
      await sql.query("update private.accounts set settings = jsonb_set(settings, '{stayDays}', to_jsonb($2::int)) where id = $1::uuid", [session.account, days])
      return {}
    },
    async delete(session, input) {
      await confirm(session, password(input))
      if (await one("select 1 as x from private.members where user_id = $1::uuid and role = 'owner'", [session.account])) throw new Refusal('owner', 403)
      // First, because without the account nobody could stop the payments any more.
      const customer = await customerOf(session.account)
      if (customer && seller) await seller.close(customer)
      else if (await isPaying(session.account)) throw new Refusal('paying', 403)
      const gone = await one("delete from private.accounts a where id = $1::uuid and not exists (select from private.members m where m.user_id = a.id and m.role = 'owner') returning 1 as x", [session.account])
      if (!gone) throw new Refusal('owner', 403)
      await note('deleted', session.account, session.origin)
      return {}
    },

    /** Gives the address of Stripe's page. Nothing is bought before they pay there. */
    async buy(session, input) {
      const { plan, billing } = input
      if (!isSold(plan) || !isBilling(billing)) throw new Refusal('input')
      const { shop, setup } = await shopFor(session)
      await take([{ name: `buy|${session.account}`, free: 20, times: [HOUR, 60, HOUR] }])
      let customer = await customerOf(session.account)
      if (!customer) {
        customer = await shop.newCustomer(session.account, session.email)
        await sql.query('update private.accounts set customer = $2 where id = $1::uuid', [session.account, customer])
      } else if (await settle(shop, customer)) throw new Refusal('has-plan', 409)
      return { url: await shop.checkout(setup, { customer, plan, billing, back: `${home}/paid` }) }
    },
    /** Changing, cancelling and invoices, on Stripe's page. Works for whoever ever paid, also once nothing is sold. */
    async manage(session) {
      const customer = await customerOf(session.account)
      const setup = await value<SellerSetup>('select config as value from private.seller')
      if (!seller || !customer || setup?.mode !== seller.mode) throw new Refusal('no-payments')
      await take([{ name: `manage|${session.account}`, free: 30, times: [HOUR, 60, HOUR] }])
      return { url: await seller.manage(setup, customer, `${home}/managed`) }
    },
    /** While someone waits for their payment to arrive. */
    async 'buy/check'(session) {
      const customer = await customerOf(session.account)
      if (seller && customer) {
        await take([{ name: `check|${session.account}`, free: 600, times: [HOUR, 60, 600] }])
        await settle(seller, customer)
      }
      return { paying: await isPaying(session.account), standing: await standing(session.account) }
    },

    /** Looks at someone's team or changes it. Always answers with the team as it is now. */
    async team(session, input) {
      const action = text(input, 'action', 20)
      let code: string | null = null
      if (action !== 'look') {
        const change: Record<string, string> = {}
        if (action === 'make' || action === 'rename') change['name'] = text(input, 'name', TEAM_NAME_MAX)
        if (action === 'uninvite' || action === 'remove') change['id'] = id(input)
        if (action === 'invite') {
          await take([{ name: `invite|${session.account}`, free: 30, times: [HOUR, 60, HOUR] }])
          code = newCode()
          change['hash'] = await invitePrint(code)
        }
        if (action === 'join') {
          await take([{ name: `join|${session.account}`, free: 10, times: [HOUR, 60, HOUR] }, ...perNetwork('join', 30, session.origin)])
          const given = readCode(text(input, 'code', 100))
          if (!given) throw new Refusal('team-code')
          change['hash'] = await invitePrint(given)
        }
        const done = await value<Input>('select private.change_team($1::uuid, $2, $3::text::jsonb, $4::int) as value', [session.account, action, JSON.stringify(change), TEAM_SEATS])
        if (typeof done?.['error'] === 'string') throw new Refusal(done['error'], 409)
        if (typeof done?.['type'] === 'string') await note(done['type'], session.account, session.origin, String(done['detail'] ?? ''))
      }
      return { ...(await value<Input>('select private.team_of($1::uuid, $2::int) as value', [session.account, TEAM_SEATS])), code }
    },

    async claim(session, input) {
      await take([{ name: `claim|${session.account}`, free: 5, times: [HOUR, 60, HOUR] }, ...perNetwork('claim', 10, session.origin)])
      return admin(await value<Input>('select private.claim($1::uuid, $2, $3) as value', [session.account, isFresh(session), text(input, 'code', 100)]))
    },
    async admin(session, input) {
      const action = text(input, 'action', 30)
      const question = isRecord(input['input']) ? input['input'] : {}
      if (action === 'sell') return sell(session, question['on'])
      if (action === 'grant' && question['plan'] !== undefined && !PLAN_IDS.slice(1).some((plan) => plan === question['plan'])) throw new Refusal('input')
      const before = Date.now()
      const answer = admin(await value('select private.administer($1::uuid, $2, $3, $4::text::jsonb) as value', [session.account, isFresh(session), action, JSON.stringify(question)]))
      if (action === 'overview' && isRecord(answer)) return { ...answer, sellerKey: seller?.mode ?? null }
      if (action === 'users' && isRecord(answer) && Array.isArray(answer['users'])) {
        const users = answer['users'].filter(isRecord)
        const teams = await sql.query<{ account: string; name: string; owner: boolean }>(
          `select a.id as account, t.name, t.owner = a.id as owner from private.accounts a left join private.team_members m on m.account = a.id join private.teams t on t.id = m.team or t.owner = a.id
           where a.id in (select x::uuid from json_array_elements_text($1::text::json) x)`, [JSON.stringify(users.map((user) => user['id']))])
        return { ...answer, users: users.map((user) => ({ ...user, team: teams.find(({ account }) => account === user['id']) ?? null })) }
      }
      return action === 'status' && isRecord(answer) ? { ...answer, version: VERSION, databaseMs: Date.now() - before } : answer
    },

    async 'copy/push'(session, input) {
      if (!Array.isArray(input['items']) || input['items'].length > 500) throw new Refusal('input')
      return sql.query('select kind, id, revision::float8 as revision, accepted from private.push_items($1::uuid, $2::text::json)', [session.account, JSON.stringify(input['items'])])
    },
    async 'copy/erase'(session) {
      await sql.query('delete from public.library_items where user_id = $1::uuid', [session.account])
      return {}
    }
  }
  /** Sets everything up at Stripe and starts taking money, or stops. */
  const sell = async (session: Session, on: unknown): Promise<unknown> => {
    if (typeof on !== 'boolean') throw new Refusal('input')
    const fresh = isFresh(session)
    admin(await value('select private.may_sell($1::uuid, $2) as value', [session.account, fresh]))
    if (on && !seller) throw new Refusal('no-seller')
    const before = await value<SellerSetup | Input>('select config as value from private.seller')
    const setup = on && seller ? await seller.prepare(home, before && 'mode' in before ? (before as SellerSetup) : null) : null
    return admin(await value('select private.sell($1::uuid, $2, $3, $4::text::jsonb) as value', [session.account, fresh, setup?.mode ?? null, setup && JSON.stringify(setup)]))
  }
  const isFresh = ({ proved }: Session): boolean => proved !== null && proved < FRESH_SECONDS
  function admin(answer: unknown): unknown {
    const error = isRecord(answer) ? answer['error'] : null
    if (typeof error === 'string') throw new Refusal(error, 403)
    return answer
  }

  /** Stays text all the way, because it can be megabytes. Always something when there is more, however large. */
  const pull = async (session: Session, input: Input): Promise<string> => {
    const after = input['after']
    if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0) throw new Refusal('input')
    return (
      (await value<string>(
        `select coalesce(json_agg(json_build_object('kind', kind, 'id', id, 'revision', revision, 'folder', folder, 'data', data) order by revision), '[]')::text as value
         from (select *, sum(coalesce(octet_length(data::text), 0)) over (order by revision) - coalesce(octet_length(data::text), 0) as before
           from (select * from public.library_items where user_id = $1::uuid and revision > $2::bigint order by revision limit 200) l) p where before < 5000000`, [session.account, after]
      )) ?? '[]'
    )
  }

  const answer = (status: number, body: string): Response =>
    new Response(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000' } })

  /** Stops reading at the limit, whatever the header said. */
  async function readText(request: Request, most: number): Promise<string> {
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of request.body ?? []) {
      size += part.length
      if (size > most) throw new Refusal('too-large', 413)
      parts.push(part)
    }
    const whole = new Uint8Array(size)
    let at = 0
    for (const part of parts) {
      whole.set(part, at)
      at += part.length
    }
    return new TextDecoder().decode(whole)
  }
  async function read(request: Request, most: number): Promise<Input> {
    const body = await readText(request, most)
    try {
      const parsed: unknown = body === '' ? {} : JSON.parse(body)
      if (isRecord(parsed)) return parsed
    } catch {
      // Answered below, without repeating what was sent.
    }
    throw new Refusal('input')
  }

  /** Stripe says that something changed. A failure makes it say so again later. */
  async function hear(request: Request): Promise<string> {
    const setup = await value<SellerSetup | Input>('select config as value from private.seller')
    const body = await readText(request, 1_000_000)
    const secret = setup && 'secret' in setup && typeof setup['secret'] === 'string' ? setup['secret'] : null
    const message = seller && secret ? await seller.listen(body, request.headers.get('stripe-signature') ?? '', secret) : null
    if (!seller || !message) throw new Refusal('signature', 400)
    if (message.customer && (await one('select 1 as x from private.accounts where customer = $1', [message.customer]))) await settle(seller, message.customer)
    return JSON.stringify({ ok: true })
  }

  async function run(request: Request, route: string): Promise<string> {
    if (request.method === 'GET' && route === 'health') {
      await sql.query('select 1 as up')
      return JSON.stringify({ ok: true, value: { version: VERSION } })
    }
    if (request.method !== 'POST') throw new Refusal('unknown', 404)
    if (route === 'seller') return hear(request)
    const origin = await originOf(request)
    const isPull = route === 'copy/pull'
    const entrance = Object.hasOwn(open, route) ? open[route] : undefined
    if (entrance) return JSON.stringify({ ok: true, value: await entrance(await read(request, SMALL), origin, request) })
    const handler = Object.hasOwn(signedIn, route) ? signedIn[route] : undefined
    if (!handler && !isPull) throw new Refusal('unknown', 404)
    const session = await sessionOf(request, origin)
    if (!session) throw new Refusal('session', 401)
    const input = await read(request, route === 'copy/push' ? LARGE : SMALL)
    return isPull ? `{"ok":true,"value":${await pull(session, input)}}` : JSON.stringify({ ok: true, value: await handler?.(session, input) })
  }

  return async (request) => {
    // Whatever stands before it depends on where it runs.
    const route = new URL(request.url).pathname.replace(/^(\/functions\/v1)?\/jay\//, '').replace(/^\//, '')
    const farewell = request.method === 'GET' && Object.hasOwn(FAREWELLS, route) ? FAREWELLS[route] : undefined
    if (farewell) return new Response(farewell, { headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } })
    try {
      return answer(200, await run(request, route))
    } catch (error) {
      if (error instanceof Refusal) return answer(error.status, JSON.stringify({ ok: false, error: error.code, ...(error.wait === null ? {} : { wait: error.wait }) }))
      if (error instanceof SellerError) return answer(502, JSON.stringify({ ok: false, error: error.code }))
      const code = isRecord(error) || error instanceof Error ? String((error as { code?: unknown }).code ?? '') : ''
      if (code === 'JY001') return answer(403, '{"ok":false,"error":"suspended"}')
      if (code.startsWith('22') || code === '23514') return answer(400, '{"ok":false,"error":"input"}')
      // The text could hold what was sent.
      console.error(`[jay] ${route.slice(0, 40)} failed`, error instanceof Error ? error.name : '', code)
      return answer(500, '{"ok":false,"error":"server"}')
    }
  }
}
