import { CURRENCY, isBilling, isSold, PRICES, SOLD, type Billing, type SoldPlan } from './plans.ts'

/**
 * Stripe, which takes the payments. JAY never sees a card: people pay on Stripe's own page and manage their
 * subscription there too. Whatever arrives from outside is only a hint to go and ask Stripe itself.
 */

const API = 'https://api.stripe.com/v1/'
/** Pinned, so that an answer never changes its shape by itself. */
const API_VERSION = '2026-09-30.endive'
const TIMEOUT_MS = 20_000
/** Older messages may have been recorded and sent again. */
const TOLERANCE_SECONDS = 300
/** How long a plan stays open after a payment failed, while Stripe tries again. */
const PATIENCE_SECONDS = 7 * 86_400
const EVENTS = [
  'checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed', 'invoice.paid', 'invoice.payment_failed'
]

type Fields = { [name: string]: string | number | boolean | Fields | readonly (string | Fields)[] }
type Answer = Record<string, unknown>
export type SellerMode = 'test' | 'live'

/** What `prepare` set up at Stripe. */
export interface SellerSetup {
  mode: SellerMode
  prices: Record<SoldPlan, Record<Billing, string>>
  /** The page where people change, cancel and see invoices. */
  portal: string
  hook: string
  /** Stripe signs its messages with this. */
  secret: string
}

export interface Paid {
  customer: string
  reference: string
  plan: SoldPlan
  billing: Billing
  /** In seconds. */
  startedAt: number
  paidUntil: number
  state: 'active' | 'ending' | 'unpaid' | 'over'
}

export interface Seller {
  mode: SellerMode
  /** Makes what is missing, and can be done again at any time. */
  prepare: (home: string, before: SellerSetup | null) => Promise<SellerSetup>
  newCustomer: (account: string, email: string) => Promise<string>
  /** The address where they pay. */
  checkout: (setup: SellerSetup, order: { customer: string; plan: SoldPlan; billing: Billing; back: string }) => Promise<string>
  manage: (setup: SellerSetup, customer: string, back: string) => Promise<string>
  /** What Stripe knows about their subscriptions, the running ones first. */
  subscriptions: (customer: string) => Promise<Paid[]>
  /** Ends everything of theirs at once, so nothing is charged any more. */
  close: (customer: string) => Promise<void>
  /** Whose subscription a message is about, or null when it isn't from Stripe. */
  listen: (body: string, signature: string, secret: string) => Promise<{ customer: string | null } | null>
}

/** Stripe said no. The code goes to whoever asked, the rest stays here. */
export class SellerError extends Error {
  constructor(readonly code: 'seller-key' | 'seller-rights' | 'seller-closed' | 'seller', readonly status: number) {
    super(code)
  }
}

const isRecord = (value: unknown): value is Answer => typeof value === 'object' && value !== null && !Array.isArray(value)
const idOf = (value: unknown): string | null => (typeof value === 'string' ? value : isRecord(value) && typeof value['id'] === 'string' ? value['id'] : null)
const listOf = (value: unknown): Answer[] => (isRecord(value) && Array.isArray(value['data']) ? value['data'].filter(isRecord) : [])
const seconds = (value: unknown): number => {
  if (typeof value !== 'number') throw new SellerError('seller', 502)
  return value
}

/** Stripe reads forms, with `a[b][0]=c` for what is inside something else. */
export function formOf(fields: Fields, prefix = ''): [string, string][] {
  return Object.entries(fields).flatMap(([name, value]): [string, string][] => {
    const key = prefix ? `${prefix}[${name}]` : name
    if (Array.isArray(value)) return formOf(Object.fromEntries(value.map((entry, index) => [String(index), entry])), key)
    return typeof value === 'object' ? formOf(value as Fields, key) : [[key, String(value)]]
  })
}

/** Reads one of Stripe's subscriptions. Null for one that isn't JAY's or was never paid for. */
export function readSubscription(value: Answer): Paid | null {
  const item = listOf(value['items'])[0]
  const price = isRecord(item?.['price']) ? item['price'] : {}
  const { plan, billing } = isRecord(price['metadata']) ? price['metadata'] : {}
  const customer = idOf(value['customer'])
  const reference = idOf(value)
  const status = value['status']
  if (!item || !customer || !reference || !isSold(plan) || !isBilling(billing) || status === 'incomplete') return null
  // The period moves on when a payment is due, also when it then fails.
  const isLate = status === 'past_due'
  const isOn = status === 'active' || status === 'trialing'
  const isEnding = value['cancel_at_period_end'] === true || typeof value['cancel_at'] === 'number'
  const periodEnd = seconds(item['current_period_end'])
  const last = typeof value['cancel_at'] === 'number' ? Math.min(periodEnd, value['cancel_at']) : periodEnd
  return {
    customer, reference, plan, billing, startedAt: seconds(value['start_date']),
    paidUntil: isLate ? seconds(item['current_period_start']) + PATIENCE_SECONDS : last,
    state: isLate ? 'unpaid' : !isOn ? 'over' : isEnding ? 'ending' : 'active'
  }
}

async function sign(text: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
/** Takes as long whichever letter is wrong. */
function same(one: string, other: string): boolean {
  let difference = one.length ^ other.length
  for (let index = 0; index < one.length; index++) difference |= one.charCodeAt(index) ^ other.charCodeAt(index)
  return difference === 0
}

const NAMES: Record<SoldPlan, string> = { maker: 'JAY Maker', professional: 'JAY Professional', enterprise: 'JAY Enterprise' }

/** Null for a key that isn't one of Stripe's secret ones. */
export function createSeller(key: string | undefined, { send = fetch, now = Date.now }: { send?: typeof fetch; now?: () => number } = {}): Seller | null {
  const kind = /^[sr]k_(test|live)_\w+$/.exec(key?.trim() ?? '')?.[1]
  if (kind !== 'test' && kind !== 'live') return null

  /** Null when Stripe has nothing under that name. */
  const ask = async (method: 'GET' | 'POST' | 'DELETE', path: string, fields: Fields = {}, once?: string): Promise<Answer | null> => {
    const form = new URLSearchParams(formOf(fields)).toString()
    const response = await send(`${API}${path}${method === 'GET' && form ? `?${form}` : ''}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { authorization: `Bearer ${key?.trim() ?? ''}`, 'stripe-version': API_VERSION, 'content-type': 'application/x-www-form-urlencoded', ...(once ? { 'idempotency-key': once } : {}) },
      ...(method === 'POST' ? { body: form } : {})
    }).catch(() => {
      throw new SellerError('seller', 502)
    })
    const answer: unknown = await response.json().catch(() => null)
    if (response.ok && isRecord(answer)) return answer
    if (response.status === 404) return null
    const problem = isRecord(answer) && isRecord(answer['error']) ? answer['error'] : {}
    // The name of the problem only: its text could repeat what was sent.
    console.error('[jay] Stripe refused', path.split(/[/?]/)[0], response.status, String(problem['code'] ?? problem['type'] ?? '').slice(0, 60))
    throw new SellerError(response.status === 401 ? 'seller-key' : response.status === 403 ? 'seller-rights' : 'seller', response.status)
  }
  const must = async (...question: Parameters<typeof ask>): Promise<Answer> => {
    const answer = await ask(...question)
    if (!answer) throw new SellerError('seller', 404)
    return answer
  }
  const made = async (...question: Parameters<typeof ask>): Promise<string> => {
    const id = idOf(await must(...question))
    if (!id) throw new SellerError('seller', 502)
    return id
  }
  const addressOf = (answer: Answer): string => {
    const { url } = answer
    if (typeof url !== 'string' || !url.startsWith('https://')) throw new SellerError('seller', 502)
    return url
  }

  async function pricesFor(plan: SoldPlan): Promise<Record<Billing, string>> {
    const product = `jay_${plan}`
    if (!(await ask('GET', `products/${product}`))) await must('POST', 'products', { id: product, name: NAMES[plan] })
    const price = async (billing: Billing): Promise<string> => {
      // The amount is part of the name, so a new price is a new one and nobody's running subscription changes.
      const amount = PRICES[plan][billing]
      const name = `jay_${plan}_${billing}_${amount}`
      const known = listOf(await must('GET', 'prices', { lookup_keys: [name], active: true }))[0]
      return idOf(known) ?? made('POST', 'prices', {
        product, currency: CURRENCY.toLowerCase(), unit_amount: amount, lookup_key: name, tax_behavior: 'inclusive',
        recurring: { interval: billing === 'annual' ? 'year' : 'month' }, metadata: { plan, billing }
      })
    }
    return { monthly: await price('monthly'), annual: await price('annual') }
  }

  const closePages = async (customer: string): Promise<void> => {
    for (const page of listOf(await must('GET', 'checkout/sessions', { customer, status: 'open', limit: 20 }))) await ask('POST', `checkout/sessions/${idOf(page) ?? ''}/expire`)
  }
  const subscriptions = async (customer: string): Promise<Paid[]> => {
    const all = listOf(await must('GET', 'subscriptions', { customer, status: 'all', limit: 100 })).flatMap((entry) => readSubscription(entry) ?? [])
    return all.toSorted((a, b) => Number(a.state === 'over') - Number(b.state === 'over') || b.startedAt - a.startedAt)
  }

  return {
    mode: kind,

    async prepare(home, before) {
      const account = await ask('GET', 'account').catch((error: unknown) => {
        // A key with only the rights JAY needs may not read this.
        if (error instanceof SellerError && error.code === 'seller-rights') return null
        throw error
      })
      if (kind === 'live' && account?.['charges_enabled'] === false) throw new SellerError('seller-closed', 403)
      const prices = { maker: await pricesFor('maker'), professional: await pricesFor('professional'), enterprise: await pricesFor('enterprise') }

      const page = {
        business_profile: { headline: 'Your JAY plan' },
        features: {
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          subscription_cancel: { enabled: true, mode: 'at_period_end' },
          subscription_update: {
            enabled: true, default_allowed_updates: ['price'], proration_behavior: 'always_invoice',
            products: SOLD.map((plan) => ({ product: `jay_${plan}`, prices: Object.values(prices[plan]) }))
          }
        }
      }
      const old = before?.mode === kind ? before : null
      const portal = idOf(old && (await ask('POST', `billing_portal/configurations/${old.portal}`, page))) ?? (await made('POST', 'billing_portal/configurations', page))

      const url = `${home}/seller`
      const hook = old && (await ask('GET', `webhook_endpoints/${old.hook}`))
      if (old && hook?.['url'] === url && hook['status'] === 'enabled') return { mode: kind, prices, portal, hook: old.hook, secret: old.secret }
      // Stripe tells the secret only once, so one whose secret is gone is useless.
      for (const entry of listOf(await must('GET', 'webhook_endpoints', { limit: 100 }))) if (entry['url'] === url) await ask('DELETE', `webhook_endpoints/${idOf(entry) ?? ''}`)
      const fresh = await must('POST', 'webhook_endpoints', { url, enabled_events: EVENTS, api_version: API_VERSION, description: 'JAY' })
      const { id, secret } = fresh
      if (typeof id !== 'string' || typeof secret !== 'string') throw new SellerError('seller', 502)
      return { mode: kind, prices, portal, hook: id, secret }
    },

    newCustomer: (account, email) => made('POST', 'customers', { email, metadata: { account } }, `jay-customer-${account}`),

    async checkout({ prices }, { customer, plan, billing, back }) {
      // Two open pages could both be paid.
      await closePages(customer)
      return addressOf(await must('POST', 'checkout/sessions', {
        mode: 'subscription', customer, success_url: back, line_items: [{ price: prices[plan][billing], quantity: 1 }]
      }))
    },
    manage: async ({ portal }, customer, back) => addressOf(await must('POST', 'billing_portal/sessions', { customer, configuration: portal, return_url: back })),

    subscriptions,
    async close(customer) {
      await closePages(customer)
      for (const { reference, state } of await subscriptions(customer)) if (state !== 'over') await ask('DELETE', `subscriptions/${reference}`)
    },

    async listen(body, signature, secret) {
      const parts = signature.split(',').map((part) => part.split('='))
      const at = Number(parts.find(([name]) => name === 't')?.[1])
      if (!Number.isSafeInteger(at) || Math.abs(now() / 1000 - at) > TOLERANCE_SECONDS) return null
      const right = await sign(`${at}.${body}`, secret)
      if (!parts.some(([name, given = '']) => name === 'v1' && same(given, right))) return null
      const event: unknown = JSON.parse(body)
      const data = isRecord(event) && isRecord(event['data']) ? event['data'] : {}
      return { customer: isRecord(data['object']) ? idOf(data['object']['customer']) : null }
    }
  }
}
