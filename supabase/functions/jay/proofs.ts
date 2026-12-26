/** Supabase Auth, only to show that an email address belongs to someone. Whatever it says is checked again here. */

export interface Proof {
  email: string
  /** Supabase's own record, which JAY has no use for afterwards. */
  id: string
}
export interface Proofs {
  /** Sends an email with a link that leads back with a code. */
  send: (email: string, back: string, challenge: string) => Promise<void>
  /** Null when the code is wrong, used or too old. */
  finish: (code: string, verifier: string) => Promise<Proof | null>
}

const TIMEOUT_MS = 15_000
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** How they got in, from a pass that came from Supabase itself a moment ago. */
function methodsOf(pass: string): string[] {
  const part = (pass.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/')
  const claims: unknown = JSON.parse(atob(part))
  const amr = isRecord(claims) ? claims['amr'] : null
  return Array.isArray(amr) ? amr.filter(isRecord).map(({ method }) => String(method)) : []
}

export function createProofs(url: string, key: string, send: typeof fetch = fetch): Proofs {
  const post = (path: string, body: object): Promise<Response> =>
    send(`${url}/auth/v1/${path}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) })
  return {
    async send(email, back, challenge) {
      const response = await post(`otp?redirect_to=${encodeURIComponent(back)}`, { email, create_user: true, code_challenge: challenge, code_challenge_method: 's256' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
    },
    async finish(code, verifier) {
      const response = await post('token?grant_type=pkce', { auth_code: code, code_verifier: verifier })
      if (response.status >= 500) throw new Error(`HTTP ${response.status}`)
      const answer: unknown = await response.json().catch(() => null)
      if (!response.ok || !isRecord(answer) || !isRecord(answer['user']) || typeof answer['access_token'] !== 'string') return null
      const { id, email, email_confirmed_at: confirmed } = answer['user']
      const methods = methodsOf(answer['access_token'])
      // Someone could have given this address a password at Supabase itself. That shows nothing.
      if (typeof id !== 'string' || typeof email !== 'string' || !email || !confirmed || methods.length === 0 || methods.includes('password')) return null
      return { id, email }
    }
  }
}
