/**
 * What stands between a browser and JAY's server. It sends the page's files with strict headers, and it is the only
 * thing that touches cookies: the page never sees the token, so nothing that runs in the page could take it away.
 * It holds no rights itself. The server checks every request again.
 */
import { LOGIN_IDS } from '../shared/account.ts'

export interface GatewayOptions {
  project: { url: string; key: string; service: string }
  /** The page's own files. */
  files: (request: Request) => Promise<Response>
  /** The visitor's address, as whoever runs this knows it, never as the visitor claims it. */
  visitor: (request: Request) => string
  /** Shared with the server, so it believes that address. Without it, limits count all visitors of this page together too. */
  key?: string | undefined
  send?: typeof fetch
}

const DAY = 86_400
/** The server ends a sign-in earlier when it isn't used. */
const KEEP_SECONDS = 180 * DAY
const TOKEN = '__Host-jay'
const PROOF = '__Host-jay-proof'
const PROOF_SECONDS = 1800
const MOST_BYTES = 20_000

const PAGE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // Nobody finds the way in through a search engine.
  'x-robots-tag': 'noindex'
}

/** Everything the page needs. The cloud copy belongs to the program and isn't reachable from here. */
const ROUTES = new Set([
  'register', 'sign-in', 'recover', 'email/start', 'email/finish', 'me', 'sign-out', 'sign-out-all', 'sessions', 'session/end', 'activity', 'prove', 'password', 'recovery-code', 'choice', 'buy', 'manage', 'settings', 'delete', 'claim', 'team', 'admin'
])
const ENDS = new Set(['sign-out', 'sign-out-all', 'delete'])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const cookie = (name: string, value: string, seconds: number | null): string => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict${seconds === null ? '' : `; Max-Age=${seconds}`}`
function cookieOf(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, value] = part.trim().split('=')
    if (key === name && value) return value
  }
  return null
}
function parse(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text || '{}')
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
async function newProof(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64(crypto.getRandomValues(new Uint8Array(48)))
  return { verifier, challenge: base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))) }
}

/** Says what someone sits at, in their own list of devices. */
export function deviceOf(agent: string): string {
  const pick = (table: [RegExp, string][]): string => table.find(([sign]) => sign.test(agent))?.[1] ?? ''
  const browser = pick([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\/|FxiOS/, 'Firefox'], [/Chrome\/|CriOS/, 'Chrome'], [/Safari\//, 'Safari']]) || 'A browser'
  const system = pick([[/iPhone/, 'an iPhone'], [/iPad/, 'an iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'a Mac'], [/CrOS/, 'a Chromebook'], [/Linux/, 'Linux']])
  return system ? `${browser} on ${system}` : browser
}

export function createGateway({ project, files, visitor, key, send = fetch }: GatewayOptions): (request: Request) => Promise<Response> {
  const answer = (status: number, body: unknown, cookies: string[] = []): Response => {
    const headers = new Headers({ ...PAGE_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    for (const entry of cookies) headers.append('set-cookie', entry)
    return new Response(JSON.stringify(body), { status, headers })
  }
  const no = (status: number, error: string): Response => answer(status, { ok: false, error })

  async function api(request: Request, route: string, origin: string): Promise<Response> {
    if (request.method !== 'POST' || !(ROUTES.has(route) || route === 'logins' || route === 'with')) return no(404, 'unknown')
    // Another website can make a browser send its cookies, but not with this origin, type and header.
    if (request.headers.get('origin') !== origin || request.headers.get('x-jay-page') !== '1' || !request.headers.get('content-type')?.startsWith('application/json')) return no(403, 'input')
    if (Number(request.headers.get('content-length') ?? 0) > MOST_BYTES) return no(413, 'too-large')
    const text = await request.text()
    if (text.length > MOST_BYTES) return no(413, 'too-large')
    const given = parse(text)
    if (!given) return no(400, 'input')
    let input = given

    if (route === 'logins') {
      const response = await send(`${project.url}/auth/v1/settings`, { headers: { apikey: project.key }, signal: AbortSignal.timeout(15_000) })
      const settings: unknown = await response.json()
      const on = isRecord(settings) && isRecord(settings['external']) ? settings['external'] : {}
      return answer(200, { ok: true, value: LOGIN_IDS.filter((id) => on[id] === true) })
    }

    const cookies: string[] = []
    if (route === 'email/start' || route === 'with') {
      const { verifier, challenge } = await newProof()
      // Kept from the page as well. `f` remembers that a password was forgotten, `r` that they want to stay signed in.
      const marks = `${input['forgot'] === true ? 'f' : '-'}${input['remember'] === true ? 'r' : '-'}`
      cookies.push(cookie(PROOF, `${marks}.${verifier}`, PROOF_SECONDS))
      if (route === 'with') {
        const provider = LOGIN_IDS.find((id) => id === input['login'])
        if (!provider) return no(400, 'input')
        const address = `${project.url}/auth/v1/authorize?${new URLSearchParams({ provider, redirect_to: `${origin}/`, code_challenge: challenge, code_challenge_method: 's256' })}`
        return answer(200, { ok: true, value: address }, cookies)
      }
      input = { email: input['email'], back: `${origin}/`, challenge }
    }
    let isForgotten = false
    if (route === 'email/finish') {
      const [marks = '', verifier = ''] = (cookieOf(request, PROOF) ?? '').split('.')
      if (!verifier) return no(401, 'proof')
      isForgotten = marks[0] === 'f'
      input = { code: input['code'], verifier, forgot: isForgotten, remember: marks[1] === 'r' }
      cookies.push(cookie(PROOF, '', 0))
    }

    const saved = cookieOf(request, TOKEN) ?? ''
    const [mark, token] = saved.split('.')
    const response = await send(`${project.service}/${route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'x-jay-device': deviceOf(request.headers.get('user-agent') ?? ''), 'x-jay-client': visitor(request),
        ...(key ? { 'x-jay-gateway': key } : {}), ...(token ? { authorization: `Bearer ${token}` } : {})
      },
      // Cloudflare knows no `error` here. An answer that leads elsewhere isn't JSON, so it fails below.
      body: JSON.stringify(input), redirect: 'manual', signal: AbortSignal.timeout(30_000)
    })
    const reply: unknown = await response.json()
    if (!isRecord(reply)) return no(502, 'server')
    const value = reply['value']
    if (isRecord(value) && typeof value['token'] === 'string') {
      const { token: fresh, ...rest } = value
      const isKept = input['remember'] === true
      cookies.push(cookie(TOKEN, `${isKept ? 'k' : 's'}.${fresh}`, isKept ? KEEP_SECONDS : null))
      return answer(response.status, { ok: true, value: { ...rest, forgot: isForgotten } }, cookies)
    }
    if ((ENDS.has(route) && reply['ok'] === true) || reply['error'] === 'session') cookies.push(cookie(TOKEN, '', 0))
    // Browsers keep no cookie longer than 400 days, so it is renewed with every visit.
    else if (route === 'me' && mark === 'k') cookies.push(cookie(TOKEN, saved, KEEP_SECONDS))
    return answer(response.status, reply, cookies)
  }

  return async (request) => {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(request, url.pathname.slice(5), url.origin)
      } catch {
        // Nothing about the request goes into a log.
        return no(502, 'server')
      }
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return no(405, 'unknown')
    const file = await files(request)
    const headers = new Headers(file.headers)
    for (const [name, value] of Object.entries(PAGE_HEADERS)) headers.set(name, value)
    // The names of the other files change with their content.
    headers.set('cache-control', url.pathname.startsWith('/assets/') && file.ok ? 'public, max-age=31536000, immutable' : 'no-store')
    headers.delete('access-control-allow-origin')
    return new Response(file.body, { status: file.status, headers })
  }
}
