import { createHmac } from 'node:crypto'

/** Just enough of Stripe for JAY: it keeps what it is told, and answers in Stripe's own shape. */
type Thing = Record<string, unknown>
const KEY = 'sk_test_madeup'

function unfold(form: URLSearchParams): Thing {
  const whole: Thing = {}
  for (const [name, value] of form) {
    const path = name.replaceAll(']', '').split('[')
    let place = whole
    for (const part of path.slice(0, -1)) place = (place[part] ??= {}) as Thing
    place[path.at(-1) ?? ''] = value
  }
  return whole
}

export interface FakeStripe {
  key: string
  send: typeof fetch
  calls: string[]
  things: Map<string, Thing>
  /** Someone fills in the page that `checkout` made. */
  pay: (url: string, at: number) => Thing
  /** Signed like Stripe does it. */
  message: (type: string, object: Thing, options?: { secret?: string; at?: number }) => { body: string; signature: string }
  down: boolean
}

export function fakeStripe(key = KEY): FakeStripe {
  const things = new Map<string, Thing>()
  const calls: string[] = []
  let count = 0
  const once = new Map<string, Thing>()
  const list = (kind: string, fits: (thing: Thing) => boolean): Thing => ({ object: 'list', data: [...things.values()].filter((thing) => thing['object'] === kind && fits(thing)) })
  const make = (object: string, given: Thing, extra: Thing = {}): Thing => {
    const id = typeof given['id'] === 'string' ? given['id'] : `${object.replace(/\W/g, '')}_${++count}`
    const thing = { ...given, ...extra, id, object }
    things.set(id, thing)
    return thing
  }
  const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status })

  const run = (method: string, path: string, given: Thing): Thing | null => {
    const [kind = '', ...rest] = path.split('/')
    const last = rest.at(-1) ?? ''
    if (path === 'account') return { id: 'acct_1', charges_enabled: true }
    if (method === 'GET' && path === 'prices') return list('price', ({ lookup_key: name }) => Object.values((given['lookup_keys'] ?? {}) as Thing).includes(name))
    if (method === 'GET' && path === 'webhook_endpoints') return list('webhook_endpoint', () => true)
    if (method === 'GET' && path === 'checkout/sessions') return list('checkout.session', ({ customer, status }) => customer === given['customer'] && status === given['status'])
    if (method === 'GET' && path === 'subscriptions') return list('subscription', ({ customer }) => customer === given['customer'])
    if (method === 'GET') return things.get(last) ?? null
    if (method === 'DELETE') {
      const thing = things.get(last)
      if (!thing) return null
      if (kind === 'subscriptions') return Object.assign(thing, { status: 'canceled' })
      things.delete(last)
      return { id: last, deleted: true }
    }
    if (last === 'expire') return Object.assign(things.get(rest.at(-2) ?? '') ?? {}, { status: 'expired' })
    if (path === 'products') return make('product', given)
    if (path === 'prices') return make('price', given)
    if (path === 'customers') return make('customer', given)
    if (path === 'webhook_endpoints') return make('webhook_endpoint', given, { status: 'enabled', secret: `whsec_${count}` })
    if (path === 'billing_portal/configurations') return make('billing_portal.configuration', given)
    if (path.startsWith('billing_portal/configurations/')) return things.get(last) ?? null
    if (path === 'billing_portal/sessions') return { id: 'bps_1', url: `https://billing.stripe.com/p/${String(given['customer'])}` }
    if (path === 'checkout/sessions') {
      const page = make('checkout.session', given, { status: 'open' })
      return Object.assign(page, { url: `https://checkout.stripe.com/c/${String(page['id'])}` })
    }
    return null
  }

  const fake: FakeStripe = {
    key, things, calls, down: false,
    send: async (input, options) => {
      const url = new URL(String(input))
      const method = options?.method ?? 'GET'
      const path = url.pathname.replace('/v1/', '')
      calls.push(`${method} ${path}`)
      if (fake.down) throw new TypeError('fetch failed')
      const headers = new Headers(options?.headers)
      if (headers.get('authorization') !== `Bearer ${key}`) return answer(401, { error: { type: 'invalid_request_error' } })
      const name = headers.get('idempotency-key')
      const known = name && once.get(name)
      if (known) return answer(200, known)
      const thing = run(method, path, unfold(method === 'POST' ? new URLSearchParams(String(options?.body)) : url.searchParams))
      if (thing && name) once.set(name, thing)
      return thing ? answer(200, thing) : answer(404, { error: { code: 'resource_missing' } })
    },
    pay(url, at) {
      const page = things.get(url.split('/').at(-1) ?? '')
      if (page?.['status'] !== 'open') throw new Error('This page is closed')
      page['status'] = 'complete'
      const { price: id } = Object.values(page['line_items'] as Thing)[0] as { price: string }
      const price = things.get(id) ?? {}
      const isYear = (price['recurring'] as Thing)['interval'] === 'year'
      return make('subscription', {}, {
        customer: page['customer'], status: 'active', start_date: at, cancel_at_period_end: false, cancel_at: null,
        items: { data: [{ price, current_period_start: at, current_period_end: at + (isYear ? 365 : 30) * 86_400 }] }
      })
    },
    message(type, object, { secret = String([...things.values()].find((thing) => thing['object'] === 'webhook_endpoint')?.['secret']), at = Math.floor(Date.now() / 1000) } = {}) {
      const body = JSON.stringify({ id: 'evt_1', type, data: { object } })
      return { body, signature: `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}` }
    }
  }
  return fake
}
