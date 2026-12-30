import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccount } from '../src/main/account/account'
import { createVault } from '../src/main/cloud/vault'
import { parseOrder } from '../src/main/ipc/account'
import { createChoiceStore } from '../src/main/plan/choice'
import { createRemote } from '../src/main/sync/remote'
import { readStanding, readUsers } from '../src/shared/admin'
import { accessFor, PRICES } from '../src/shared/plans'
import { createSeller, formOf } from '../supabase/functions/jay/seller'
import { openOnline, serveOnline, type Online, type Reply } from './onlineServer'
import { plainFile, testSeal } from './safe'
import { fakeStripe } from './stripe'

const PASSWORD = 'quiet marble lantern'
const cipher = { isSecure: async () => true, seal: async (text: string) => Buffer.from(text), open: async (sealed: Buffer) => sealed.toString() }
const stripe = fakeStripe()
let online: Online
type Who = Record<string, unknown>

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  online = await openOnline(null, createSeller(stripe.key, { send: stripe.send }))
}, 60_000)
afterAll(() => online.db.close())
beforeEach(async () => {
  await online.empty()
  stripe.things.clear()
  stripe.calls.length = 0
  stripe.down = false
})

const register = async (email: string): Promise<Who> => (await online.post('register', { email, password: PASSWORD, remember: true })).value ?? {}
const ask = (who: Who, route: string, input: object = {}): Promise<Reply> => online.post(route, input, who)
const act = (who: Who, action: string, input: object = {}): Promise<Reply> => ask(who, 'admin', { action, input })
const idOf = (who: Who): string => (who['account'] as { id: string }).id
const planOf = async (who: Who): Promise<string> => accessFor({ now: Date.now(), picked: 'community', standing: readStanding((await ask(who, 'me')).value?.['standing'], Date.now()) }).plan
const now = (): number => Math.floor(Date.now() / 1000)
/** A message from Stripe. */
const tell = async (type: string, object: object, options = {}): Promise<number> => {
  const { body, signature } = stripe.message(type, { ...object }, options)
  return (await online.handle(new Request('https://server.example/jay/seller', { method: 'POST', body, headers: { 'stripe-signature': signature } }))).status
}
const live = async (): Promise<void> => void (await online.db.exec("update private.seller set state = 'live'"))

async function selling(): Promise<Who> {
  const owner = await register('owner@example.com')
  expect((await ask(owner, 'claim', { code: await online.ownerCode() })).ok).toBe(true)
  expect(await act(owner, 'sell', { on: true })).toMatchObject({ ok: true })
  return owner
}
async function paying(email: string, order: object = { plan: 'professional', billing: 'monthly' }): Promise<{ who: Who; subscription: Who }> {
  const who = await register(email)
  const page = await ask(who, 'buy', order)
  expect(page).toMatchObject({ ok: true })
  const subscription = stripe.pay(String(page.value?.['url']), now() - 60)
  expect(await tell('checkout.session.completed', { customer: subscription['customer'], subscription: subscription['id'] })).toBe(200)
  return { who, subscription }
}

describe('starting to sell', () => {
  it('is up to the owner, with a fresh password, and sets everything up at Stripe once', async () => {
    const owner = await selling()
    const someone = await register('someone@example.com')
    expect(await act(someone, 'sell', { on: true })).toMatchObject({ error: 'owner-only' })
    await online.db.query("insert into private.members (user_id, role) values ($1, 'admin')", [idOf(someone)])
    expect(await act(someone, 'sell', { on: true })).toMatchObject({ error: 'owner-only' })
    const prices = [...stripe.things.values()].filter(({ object }) => object === 'price')
    expect(prices.map((price) => Number(price['unit_amount'])).toSorted((a, b) => a - b)).toEqual([499, 999, 1999, 4999, 9999, 19999])
    expect(prices.every((price) => price['currency'] === 'gbp')).toBe(true)

    const made = stripe.things.size
    expect((await act(owner, 'sell', { on: true })).ok).toBe(true)
    expect(stripe.things.size).toBe(made)
    expect((await act(owner, 'overview')).value).toMatchObject({ selling: 'test', sellerKey: 'test', paying: 0 })
    await online.pass(400)
    expect(await act(owner, 'sell', { on: false })).toMatchObject({ error: 'password' })
    // Neither the key nor what messages are signed with ever leaves the server.
    const answers = JSON.stringify([await act(owner, 'overview'), await act(owner, 'log'), await ask(owner, 'me')])
    for (const secret of [stripe.key, 'whsec_']) expect(answers).not.toContain(secret)
    expect(JSON.stringify((await online.db.query('select * from private.seller')).rows)).not.toContain(stripe.key)
  })

  it('stays off while Stripe can’t be reached, and says that a key is missing', async () => {
    const owner = await register('owner@example.com')
    await ask(owner, 'claim', { code: await online.ownerCode() })
    stripe.down = true
    expect(await act(owner, 'sell', { on: true })).toMatchObject({ status: 502, error: 'seller' })
    expect((await act(owner, 'overview')).value).toMatchObject({ selling: null })
    for (const key of [undefined, '', 'pk_live_1', 'sk_live_', 'nonsense']) expect(createSeller(key)).toBeNull()
    expect(createSeller(' rk_live_abc ')?.mode).toBe('live')
  })

  it('shows payments only to administrators while they are tried out', async () => {
    await selling()
    const someone = await register('someone@example.com')
    expect((await ask(someone, 'me')).value?.['standing']).toMatchObject({ selling: null, settings: { openProfessional: false } })
    expect(await ask(someone, 'buy', { plan: 'maker', billing: 'monthly' })).toMatchObject({ error: 'not-selling' })
  })

  it('ends free picks for everyone, also for JAY from before there were payments', async () => {
    await selling()
    await online.db.exec(`update private.app set settings = settings || '{"openProfessional": true}'`)
    const someone = await register('someone@example.com')
    await ask(someone, 'choice', { plan: 'professional', billing: 'annual', at: 1 })
    expect((await online.db.query<{ p: string }>('select private.level_of($1) p', [idOf(someone)])).rows[0]?.p).toBe('professional')
    await live()
    expect((await ask(someone, 'me')).value?.['standing']).toMatchObject({ selling: 'live', settings: { openProfessional: false }, kind: 'COMMUNITY' })
    expect(await planOf(someone)).toBe('community')
  })
})

describe('buying a plan', () => {
  beforeEach(async () => {
    await selling()
    await live()
  })

  it('opens it when Stripe says that they paid, and not before', async () => {
    const who = await register('someone@example.com')
    const page = await ask(who, 'buy', { plan: 'maker', billing: 'annual' })
    expect(await planOf(who)).toBe('community')
    expect((await ask(who, 'buy/check')).value).toMatchObject({ paying: false })
    stripe.pay(String(page.value?.['url']), now() - 60)
    expect((await ask(who, 'buy/check')).value).toMatchObject({ paying: true })
    expect(await planOf(who)).toBe('maker')
    // JAY from before only knows Professional, so it doesn't open that for the smaller one.
    expect((await ask(who, 'me')).value?.['standing']).toMatchObject({ subscription: null, access: null, paid: { plan: 'maker', billing: 'annual', state: 'active' } })
    expect((await ask(who, 'activity')).value).toMatchObject([{ type: 'subscribed', detail: 'Maker, annual' }, { type: 'registered' }])
  })

  it('opens nothing for a pick unless the administrator allows it', async () => {
    await online.db.exec('update private.seller set state = null')
    const who = await register('someone@example.com')
    for (const plan of ['maker', 'professional', 'enterprise']) {
      expect((await ask(who, 'choice', { plan, billing: 'monthly', at: 1 })).ok).toBe(true)
      expect((await ask(who, 'me')).value?.['standing']).toMatchObject({ kind: 'COMMUNITY', settings: { openProfessional: false } })
      expect(await planOf(who)).toBe('community')
    }
  })

  it('sells Enterprise like the others', async () => {
    const who = await register('someone@example.com')
    const page = await ask(who, 'buy', { plan: 'enterprise', billing: 'monthly' })
    expect(await planOf(who)).toBe('community')
    stripe.pay(String(page.value?.['url']), now() - 60)
    expect((await ask(who, 'buy/check')).value).toMatchObject({ paying: true })
    const { value } = await ask(who, 'me')
    expect(value?.['standing']).toMatchObject({ pays: { plan: 'enterprise', billing: 'monthly', state: 'active' } })
    // JAY from before Enterprise was sold opens Professional for it.
    expect(value?.['standing']).toMatchObject({ kind: 'PROFESSIONAL', paid: { plan: 'professional' }, subscription: { plan: 'professional' } })
    expect(accessFor({ now: now() * 1000, standing: readStanding(value?.['standing'], now() * 1000) })).toMatchObject({ plan: 'enterprise', limits: { simulationSeconds: 180 }, subscription: { plan: 'enterprise' } })
  })

  it('can’t be talked into it by anyone but Stripe', async () => {
    const who = await register('someone@example.com')
    const customer = async (): Promise<unknown> => (await online.db.query<{ customer: unknown }>('select customer from private.accounts where id = $1', [idOf(who)])).rows[0]?.customer
    const page = await ask(who, 'buy', { plan: 'professional', billing: 'monthly' })
    const forged = { customer: await customer(), status: 'active' }
    expect(await tell('customer.subscription.created', forged, { secret: 'whsec_guess' })).toBe(400)
    expect(await tell('customer.subscription.created', forged, { at: now() - 600 })).toBe(400)
    // Even a true signature is only a hint to ask Stripe itself.
    expect(await tell('customer.subscription.created', forged)).toBe(200)
    expect(await planOf(who)).toBe('community')
    for (const input of [{ plan: 'ultimate', billing: 'monthly' }, { plan: 'maker' }, { plan: 'community', billing: 'monthly' }]) expect(await ask(who, 'buy', input)).toMatchObject({ error: 'input' })
    await ask(who, 'choice', { plan: 'enterprise', billing: 'monthly', at: 1 })
    expect(await planOf(who)).toBe('community')
    expect(await online.post('buy', { plan: 'maker', billing: 'monthly' })).toMatchObject({ error: 'session' })
    expect(page.value).toEqual({ url: expect.stringMatching(/^https:\/\/checkout\.stripe\.com\//) as string })
  })

  it('never lets someone pay twice', async () => {
    const who = await register('someone@example.com')
    const first = await ask(who, 'buy', { plan: 'maker', billing: 'monthly' })
    const second = await ask(who, 'buy', { plan: 'professional', billing: 'monthly' })
    expect(() => stripe.pay(String(first.value?.['url']), now())).toThrow('closed')
    stripe.pay(String(second.value?.['url']), now() - 60)
    // Its message was lost, but the next try to buy finds it.
    expect(await ask(who, 'buy', { plan: 'maker', billing: 'monthly' })).toMatchObject({ error: 'has-plan' })
    expect(await planOf(who)).toBe('professional')
  })

  it('follows a renewal, a change, a failed payment, a cancellation and the end', async () => {
    const { who, subscription } = await paying('someone@example.com')
    const items = subscription['items'] as { data: Record<string, unknown>[] }
    const item = items.data[0] ?? {}
    const paid = async (): Promise<unknown> => ((await ask(who, 'me')).value?.['standing'] as Who)['paid']
    const maker = [...stripe.things.values()].find((thing) => thing['object'] === 'price' && thing['unit_amount'] === String(PRICES.maker.monthly))
    Object.assign(item, { price: maker })
    await tell('customer.subscription.updated', subscription)
    expect(await paid()).toMatchObject({ plan: 'maker', state: 'active' })

    // The period goes on although the payment for it failed.
    Object.assign(item, { current_period_start: now() - 86_400, current_period_end: now() + 29 * 86_400 })
    subscription['status'] = 'past_due'
    await tell('invoice.payment_failed', { customer: subscription['customer'] })
    expect(await paid()).toMatchObject({ state: 'unpaid', paidUntil: (Number(item['current_period_start']) + 7 * 86_400) * 1000 })
    Object.assign(subscription, { status: 'active', cancel_at_period_end: true })
    await tell('customer.subscription.updated', subscription)
    expect(await paid()).toMatchObject({ state: 'ending', paidUntil: Number(item['current_period_end']) * 1000 })
    expect(await planOf(who)).toBe('maker')
    subscription['status'] = 'canceled'
    await tell('customer.subscription.deleted', subscription)
    expect(await planOf(who)).toBe('community')
    expect(((await ask(who, 'activity')).value as unknown as { type: string }[]).map(({ type }) => type)).toEqual(['subscription-ended', 'subscription-cancelled', 'payment-failed', 'subscription-changed', 'subscribed', 'registered'])
    // Someone who comes back is the same customer.
    expect((await ask(who, 'buy', { plan: 'maker', billing: 'monthly' })).ok).toBe(true)
    expect([...stripe.things.values()].filter(({ object }) => object === 'customer')).toHaveLength(1)
  })

  it('asks by itself when a renewal was never told', async () => {
    const { who, subscription } = await paying('someone@example.com')
    await online.db.exec("update private.subscriptions set started_at = now() - interval '40 days', paid_until = now() - interval '1 day'")
    expect(await planOf(who)).toBe('professional')
    Object.assign((subscription['items'] as { data: object[] }).data[0] ?? {}, { current_period_end: now() + 20 * 86_400 })
    await ask(who, 'me')
    await vi.waitFor(async () => expect((await online.db.query('select 1 from private.subscriptions where paid_until > now()')).rows).toHaveLength(1))
  })

  it('leads to Stripe for changes, also once nothing is sold', async () => {
    const { who } = await paying('someone@example.com')
    await online.db.exec('update private.seller set state = null')
    expect((await ask(who, 'manage')).value).toEqual({ url: expect.stringMatching(/^https:\/\/billing\.stripe\.com\//) as string })
    expect(await planOf(who)).toBe('professional')
    expect(await ask(await register('other@example.com'), 'manage')).toMatchObject({ error: 'no-payments' })
  })

  it('stops the payments before an account goes', async () => {
    const { who, subscription } = await paying('someone@example.com')
    stripe.down = true
    expect(await ask(who, 'delete', { password: PASSWORD })).toMatchObject({ error: 'seller' })
    expect((await ask(who, 'me')).ok).toBe(true)
    stripe.down = false
    expect((await ask(who, 'delete', { password: PASSWORD })).ok).toBe(true)
    expect(subscription['status']).toBe('canceled')
  })
})

describe('what the administrator gives', () => {
  it('can be any plan, also Enterprise, and nobody can give one to themselves', async () => {
    const owner = await selling()
    await live()
    const who = await register('someone@example.com')
    const id = idOf(who)
    expect(await act(who, 'grant', { id, plan: 'enterprise', until: null, note: '' })).toMatchObject({ error: 'not-allowed' })
    expect(await act(owner, 'grant', { id, plan: 'everything', until: null, note: '' })).toMatchObject({ error: 'input' })
    for (const plan of ['maker', 'professional', 'enterprise']) {
      expect((await act(owner, 'grant', { id, plan, until: null, note: '' })).ok).toBe(true)
      expect(await planOf(who)).toBe(plan)
      // A smaller gift isn't Professional for JAY from before.
      expect((await ask(who, 'me')).value?.['standing']).toMatchObject({ access: plan === 'maker' ? null : 'granted' })
    }
    expect((await act(owner, 'log')).value).toMatchObject([{ action: 'granted', detail: 'Enterprise, No end' }, { detail: 'Professional, No end' }, { detail: 'Maker, No end' }, { action: 'refused' }, { action: 'selling-started' }, { action: 'owner-set-up' }, { action: 'code-made' }])
    // JAY from before gives without saying what.
    await act(owner, 'grant', { id, until: Date.now() + 1000, note: '' })
    expect(await planOf(who)).toBe('professional')
  })

  it('doesn’t take away what someone pays for, nor delete them', async () => {
    const owner = await selling()
    await live()
    const { who } = await paying('someone@example.com')
    const id = idOf(who)
    for (const action of ['revoke', 'delete']) expect(await act(owner, action, { id, note: '' })).toMatchObject({ error: 'paying' })
    expect(readUsers((await act(owner, 'users', { search: '', filter: 'paying', offset: 0 })).value)).toMatchObject({ total: 1, users: [{ plan: 'professional', paid: { plan: 'professional', billing: 'monthly' } }] })
    await act(owner, 'suspend', { id })
    expect(await planOf(who)).toBe('community')
    expect(await ask(who, 'buy', { plan: 'maker', billing: 'monthly' })).toMatchObject({ error: 'no-buying' })
  })
})

describe('JAY’s side of it', () => {
  async function bench(send: (address: string) => void) {
    const { project, close } = await serveOnline(online)
    const folder = await mkdtemp(join(tmpdir(), 'jay-pay-'))
    const remote = createRemote({ project, vault: await createVault(plainFile(join(folder, 'session.json')), cipher, testSeal()), mayConnect: () => true })
    const account = createAccount({ remote, choices: await createChoiceStore(plainFile(join(folder, 'plan.json'))), onSignIn: async () => undefined, openBrowser: async (address) => send(address), now: Date.now, every: 5 })
    await account.signIn({ email: 'someone@example.com', password: PASSWORD, create: true })
    return { account, remote, close }
  }

  it('opens Stripe’s page, waits for the payment, and stops waiting when told', async () => {
    await selling()
    await live()
    const opened: string[] = []
    const { account, close } = await bench((address) => {
      opened.push(address)
      if (opened.length === 2) setTimeout(() => stripe.pay(address, now() - 60), 20)
    })
    const given = account.buy({ plan: 'maker', billing: 'monthly' })
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    account.cancel()
    expect(await given).toBe(false)
    expect(await account.buy({ plan: 'professional', billing: 'monthly' })).toBe(true)
    await account.manage()
    expect(opened.at(-1)).toMatch(/^https:\/\/billing\.stripe\.com\//)
    close()
  })

  it('opens no page but Stripe’s, and takes no odd orders', async () => {
    const open = vi.fn()
    const { remote, close } = await bench(open)
    for (const address of ['https://checkout.stripe.com.evil.example/', 'http://checkout.stripe.com/', 'file:///etc/passwd', 'x']) {
      const account = createAccount({ remote: { ...remote, manage: async () => address }, choices: { get: () => null, set: async () => undefined, leave: async () => undefined }, onSignIn: async () => undefined, openBrowser: async (page) => open(page), now: Date.now })
      await expect(account.manage()).rejects.toThrow('isn’t Stripe’s')
    }
    expect(open).not.toHaveBeenCalled()
    for (const bad of [null, { plan: 'community', billing: 'monthly' }, { plan: 'maker', billing: 'never' }]) expect(() => parseOrder(bad)).toThrow(TypeError)
    close()
  })

  it('writes what Stripe reads', () => {
    expect(formOf({ a: { b: [{ c: 1 }, 'x'] }, d: true })).toEqual([['a[b][0][c]', '1'], ['a[b][1]', 'x'], ['d', 'true']])
  })
})
