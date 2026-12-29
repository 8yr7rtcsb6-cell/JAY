import type { PGlite } from '@electric-sql/pglite'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Proof, Proofs } from '../supabase/functions/jay/proofs'
import type { Seller } from '../supabase/functions/jay/seller'
import { createService } from '../supabase/functions/jay/service'
import { openDatabase } from './database'

export interface Reply {
  status: number
  ok: boolean
  value?: Record<string, unknown>
  error?: string
  wait?: number
}
interface From {
  token?: unknown
  ip?: string
  device?: string
  headers?: Record<string, string>
}

export interface Online {
  db: PGlite
  handle: (request: Request) => Promise<Response>
  post: (route: string, input?: object, from?: From) => Promise<Reply>
  /** What the next code from an email or from Google shows. */
  proofs: Map<string, Proof>
  mails: { email: string; back: string; challenge: string }[]
  /** Moves everything the server remembers into the past. */
  pass: (seconds: number) => Promise<void>
  ownerCode: () => Promise<string>
  /** Someone opening their mail. */
  onMail: (back: string) => void
  empty: () => Promise<void>
}

/** The real service on the real migrations. Only the emails and the web in between are made up. */
export async function openOnline(gatewayKey: string | null = null, seller: Seller | null = null): Promise<Online> {
  const db = await openDatabase()
  const proofs = new Map<string, Proof>()
  const mails: Online['mails'] = []
  const sender: Proofs = {
    send: async (email, back, challenge) => {
      mails.push({ email, back, challenge })
      online.onMail(back)
    },
    finish: async (code) => {
      const proof = proofs.get(code) ?? null
      proofs.delete(code)
      return proof
    }
  }
  const handle = createService({ sql: { query: async <T>(text: string, values: readonly unknown[] = []) => (await db.query<T>(text, [...values])).rows }, proofs: sender, gatewayKey, seller, home: 'https://server.example/jay', later: (work) => void work })
  const online: Online = {
    db, handle, proofs, mails,
    onMail: () => undefined,
    empty: async () => {
      mails.length = 0
      await db.exec(`truncate private.accounts, private.sessions, private.tries, private.events, private.admin_log, private.owner_code cascade;
        update private.seller set state = null, config = '{}';
        update private.app set setup_at = null, settings = '{"openProfessional": true, "community": [], "blockedProviders": [], "blockedIntegrations": [], "notice": ""}'`)
    },
    post: async (route, input = {}, { token, ip = '203.0.113.7', device = 'JAY on Linux', headers = {} } = {}) => {
      const response = await handle(new Request(`https://example.com/jay/${route}`, {
        method: 'POST', body: JSON.stringify(input),
        headers: { 'cf-connecting-ip': ip, 'x-jay-device': device, ...(token ? { authorization: `Bearer ${String(token)}` } : {}), ...headers }
      }))
      return { status: response.status, ...((await response.json()) as Omit<Reply, 'status'>) }
    },
    pass: async (seconds) => {
      const back = `- interval '${seconds} seconds'`
      await db.exec(`update private.sessions set created_at = created_at ${back}, seen_at = seen_at ${back}, expires_at = expires_at ${back}, ends_at = ends_at ${back}, proved_at = proved_at ${back}, mailed_at = mailed_at ${back};
        update private.tries set at = at ${back}, until = until ${back}; update private.owner_code set until = until ${back}`)
    },
    ownerCode: async () => (await db.query<{ code: string }>('select code from private.new_owner_code()')).rows[0]?.code ?? ''
  }
  return online
}

/** The same behind an address, for JAY's own side of it. */
export async function serveOnline(online: Online, services: object = {}): Promise<{ project: { url: string; key: string; service: string }; paths: string[]; close: () => void }> {
  const paths: string[] = []
  const server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      paths.push(request.url ?? '')
      // The one thing JAY asks Supabase itself.
      if (request.url === '/auth/v1/settings') return void response.writeHead(200).end(JSON.stringify({ external: services }))
      const headers = new Headers({ 'cf-connecting-ip': '203.0.113.7' })
      for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(name, value)
      const ask = new Request(`http://localhost${request.url ?? ''}`, { method: request.method ?? 'GET', headers, ...(parts.length > 0 ? { body: Buffer.concat(parts) } : {}) })
      void online.handle(ask).then(async (answer) => response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text()))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { project: { url, key: 'public', service: `${url}/jay` }, paths, close: () => void server.close() }
}
