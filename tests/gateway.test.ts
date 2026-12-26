import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGateway, deviceOf } from '../src/web/gateway'
import { openOnline, type Online } from './onlineServer'

const SITE = 'https://jay.example'
const EMAIL = 'ada@example.com'
const PASSWORD = 'quiet marble lantern'
const KEY = 'a key both sides know'
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

let online: Online
beforeAll(async () => {
  online = await openOnline(KEY)
}, 30_000)
beforeEach(() => online.empty())

/** One browser, with its own cookies, at the page. The real gateway talks to the real service. */
function browser(ip = '198.51.100.1') {
  const jar = new Map<string, string>()
  const sent: { url: string; headers: Headers }[] = []
  const gateway = createGateway({
    project: { url: 'https://project.example', key: 'public', service: 'https://project.example/functions/v1/jay' }, key: KEY,
    files: async () => new Response('page', { headers: { 'content-type': 'text/html' } }),
    visitor: () => ip,
    send: async (address, init) => {
      // Cloudflare's own fetch refuses anything else, and only there.
      expect(['follow', 'manual', undefined]).toContain(init?.redirect)
      const request = new Request(String(address), init)
      sent.push({ url: request.url, headers: request.headers })
      // Every visitor reaches the service from the same address.
      request.headers.set('cf-connecting-ip', '192.0.2.200')
      return request.url.endsWith('/settings') ? Response.json({ external: { google: true, email: true } }) : online.handle(request)
    }
  })
  const post = async (route: string, input: object = {}, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown>; cookies: string[] }> => {
    const response = await gateway(new Request(`${SITE}/api/${route}`, {
      method: 'POST', body: JSON.stringify(input),
      headers: { origin: SITE, 'content-type': 'application/json', 'x-jay-page': '1', 'user-agent': CHROME, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '), ...headers }
    }))
    const cookies = response.headers.getSetCookie()
    for (const entry of cookies) {
      const [name = '', value = ''] = (entry.split(';')[0] ?? '').split('=')
      if (value) jar.set(name, value)
      else jar.delete(name)
    }
    return { status: response.status, body: (await response.json()) as Record<string, unknown>, cookies }
  }
  return { gateway, post, jar, sent }
}
const credentials = { email: EMAIL, password: PASSWORD, remember: false }
afterEach(() => vi.useRealTimers())

describe('the web page', () => {
  it('signs in with a cookie no script can read, and never hands out the token', async () => {
    const { post, jar } = browser()
    const { body, cookies } = await post('register', credentials)
    expect(body).toMatchObject({ ok: true, value: { account: { email: EMAIL }, recovery: expect.any(String) as string } })
    const token = jar.get('__Host-jay')?.split('.')[1] ?? ''
    expect(token).toHaveLength(43)
    expect(JSON.stringify(body)).not.toContain(token)
    expect(cookies).toEqual([`__Host-jay=s.${token}; Path=/; HttpOnly; Secure; SameSite=Strict`])
    expect((await post('me')).body).toMatchObject({ value: { account: { email: EMAIL } } })
    expect((await post('sessions')).body['value']).toMatchObject([{ device: 'Chrome on Windows', current: true }])
  })

  it('keeps the cookie after the browser is closed only for “Remember me”, and renews it', async () => {
    const { post } = browser()
    await post('register', credentials)
    const { cookies } = await post('sign-in', { ...credentials, remember: true })
    expect(cookies[0]).toMatch(/^__Host-jay=k\..+Max-Age=\d+$/)
    expect((await post('me')).cookies).toEqual(cookies)
  })

  it('ends the sign-in on the server too, so an old cookie opens nothing', async () => {
    const { post, jar } = browser()
    await post('register', credentials)
    const old = jar.get('__Host-jay') ?? ''
    expect((await post('sign-out')).cookies[0]).toContain('Max-Age=0')
    expect(jar.size).toBe(0)
    jar.set('__Host-jay', old)
    expect(await post('me')).toMatchObject({ status: 401, body: { error: 'session' } })
    expect(jar.size).toBe(0)
  })

  it('answers no other website', async () => {
    const { post, gateway, sent } = browser()
    await post('register', credentials)
    const before = sent.length
    const strangers: Record<string, string>[] = [{ origin: 'https://evil.example' }, { origin: '' }, { origin: 'null' }, { 'content-type': 'text/plain' }, { 'x-jay-page': '' }]
    for (const headers of strangers) expect((await post('sign-out-all', {}, headers)).status).toBe(403)
    expect((await gateway(new Request(`${SITE}/api/me`))).status).toBe(404)
    expect(sent).toHaveLength(before)
  })

  it('leads only to what the page needs', async () => {
    const { post, sent } = browser()
    for (const route of ['copy/pull', 'copy/push', 'copy/erase', '../rest/v1/x', 'toString', 'health', '']) expect([404, 405]).toContain((await post(route)).status)
    expect((await post('register', { ...credentials, more: 'x'.repeat(30_000) })).status).toBe(413)
    expect(sent).toHaveLength(0)
  })

  it('counts wrong passwords by visitor, though all come through one address', async () => {
    const [first, second] = [browser(), browser('198.51.100.77')]
    await first.post('register', credentials)
    for (let index = 0; index < 5; index++) expect((await first.post('sign-in', { ...credentials, password: 'wrong wrong wrong' })).body['error']).toBe('sign-in')
    expect((await first.post('sign-in', credentials)).body).toMatchObject({ error: 'wait' })
    expect((await second.post('sign-in', credentials)).status).toBe(200)
  })

  it('sets a new password through the email, only in the browser that asked', async () => {
    const [mine, other] = [browser(), browser()]
    await mine.post('register', credentials)
    await mine.post('sign-out')
    const { cookies } = await mine.post('email/start', { email: EMAIL, forgot: true, back: 'https://evil.example/', challenge: 'x' })
    expect(cookies[0]).toMatch(/^__Host-jay-proof=f-\..+HttpOnly; Secure; SameSite=Strict/)
    // Where the link leads isn't up to whoever asks.
    expect(online.mails).toMatchObject([{ email: EMAIL, back: `${SITE}/` }])
    online.proofs.set('good', { email: EMAIL, id: '00000000-0000-4000-8000-00000000000a' })
    expect((await other.post('email/finish', { code: 'good' })).body).toMatchObject({ error: 'proof' })
    expect((await mine.post('email/finish', { code: 'good' })).body).toMatchObject({ value: { forgot: true, mustSetPassword: true } })
    expect((await mine.post('password', { password: '', next: 'velvet harbour cactus' })).status).toBe(200)
    expect((await other.post('sign-in', { ...credentials, password: 'velvet harbour cactus' })).status).toBe(200)
  })

  it('opens the administration to the owner from any browser, and to nobody else', async () => {
    const [owner, elsewhere, user] = [browser(), browser('203.0.113.99'), browser()]
    await owner.post('register', credentials)
    await user.post('register', { ...credentials, email: 'bob@example.com' })
    expect((await owner.post('claim', { code: await online.ownerCode() })).status).toBe(200)
    await elsewhere.post('sign-in', credentials)
    expect((await elsewhere.post('admin', { action: 'overview' })).body).toMatchObject({ value: { role: 'owner', users: 2 } })
    const { value } = (await elsewhere.post('admin', { action: 'users', input: { search: 'bob' } })).body as { value: { users: { id: string }[] } }
    const id = value.users[0]?.id
    expect((await elsewhere.post('admin', { action: 'grant', input: { id } })).status).toBe(200)
    expect((await user.post('me')).body).toMatchObject({ value: { standing: { kind: 'PROFESSIONAL', access: 'granted' } } })
    for (const action of ['overview', 'users', 'grant', 'security', 'status', 'settings', 'role']) expect((await user.post('admin', { action, input: { id, role: 'admin' } })).body).toMatchObject({ ok: false, error: 'not-allowed' })
  })

  it('signs in with Google without letting the page choose where that leads', async () => {
    const { post, jar } = browser()
    expect((await post('logins')).body).toEqual({ ok: true, value: ['google'] })
    const { body } = await post('with', { login: 'google', redirect_to: 'https://evil.example' })
    const address = new URL(String(body['value']))
    expect(address.origin + address.pathname).toBe('https://project.example/auth/v1/authorize')
    expect(address.searchParams.get('redirect_to')).toBe(`${SITE}/`)
    expect(jar.has('__Host-jay-proof')).toBe(true)
    expect((await post('with', { login: 'github' })).status).toBe(400)
  })

  it('sends its files with a policy that allows nothing from elsewhere', async () => {
    const { gateway } = browser()
    const response = await gateway(new Request(`${SITE}/`))
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'; script-src 'self'; style-src 'self'")
    expect(response.headers.get('content-security-policy')).not.toMatch(/unsafe|data:|\*/)
    expect(Object.fromEntries(response.headers)).toMatchObject({ 'x-frame-options': 'DENY', 'cache-control': 'no-store', 'strict-transport-security': expect.stringContaining('max-age') as string })
    expect((await gateway(new Request(`${SITE}/`, { method: 'PUT' }))).status).toBe(405)
  })

  it('names devices so that people recognise them', () => {
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1')).toBe('Safari on an iPhone')
    expect(deviceOf('curl/8')).toBe('A browser')
  })
})
