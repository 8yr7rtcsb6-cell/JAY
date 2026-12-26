import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { CloudCopyError, type Remote } from '../sync/remote'

/** Always the same port, because Supabase only sends people back to addresses that are on its list. */
export const CALLBACK_PORT = 47823
const PATH = '/signed-in'
const PATIENCE_MS = 5 * 60_000
/** An email takes longer than a click. */
const EMAIL_PATIENCE_MS = 15 * 60_000

const PAGE = '<!doctype html><html lang="en"><meta charset="utf-8"><title>JAY</title><body style="font:18px system-ui;display:grid;place-items:center;height:90vh;background:#050b1a;color:#e6f1ff"><p>You can close this page and go back to JAY.</p></body></html>'

export interface BrowserLogin {
  code: string
  /** Proves to Supabase that whoever asks for the sign-in also started it. A stolen code is worthless without it. */
  verifier: string
}

interface Options {
  /** The address to open, given where to come back to and the fingerprint of the verifier. */
  address: (back: string, challenge: string) => string
  /** Opens the browser. For an email with a link there is nothing to open, and this sends it. */
  open: (address: string) => Promise<unknown>
  signal: AbortSignal
  port?: number
  patience?: number
}

/** Signs in with the user's own browser, so JAY never sees a Google or Apple password. */
export function signInWithBrowser({ address, open, signal, port = CALLBACK_PORT, patience = PATIENCE_MS }: Options): Promise<BrowserLogin> {
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const back = `http://127.0.0.1:${port}${PATH}`
  const limit = AbortSignal.any([signal, AbortSignal.timeout(patience)])

  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', back)
      // The host check keeps out websites that point their own name at this computer.
      if (request.method !== 'GET' || url.pathname !== PATH || request.headers.host !== `127.0.0.1:${port}`) return void response.writeHead(404).end()
      const code = url.searchParams.get('code')
      const problem = url.searchParams.get('error')
      if (!code && !problem) return void response.writeHead(400).end()
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }).end(PAGE)
      if (code) finish(() => resolve({ code, verifier }))
      else finish(() => reject(new CloudCopyError(problem === 'access_denied' ? 'You weren’t signed in, because it was cancelled in the browser.' : 'The sign-in didn’t work. Try again in a moment.')))
    })
    const stop = (): void => finish(() => reject(new CloudCopyError(signal.aborted ? 'Sign-in cancelled.' : 'The sign-in took too long. Try again.')))
    const finish = (settle: () => void): void => {
      limit.removeEventListener('abort', stop)
      server.close()
      settle()
    }
    if (limit.aborted) return stop()
    limit.addEventListener('abort', stop)
    server.once('error', () => finish(() => reject(new CloudCopyError('Another program is using the connection JAY needs for this. Close other copies of JAY and try again.'))))
    server.listen(port, '127.0.0.1', () => {
      open(address(back, challenge)).catch((error: unknown) => finish(() => reject(error instanceof CloudCopyError ? error : new CloudCopyError('JAY couldn’t open your browser.'))))
    })
  })
}

/** The same with a link in an email. There is no browser to open: the person does that from their mail. */
export function signInWithMail({ email, remote, ...options }: { email: string; remote: Pick<Remote, 'sendLink'>; signal: AbortSignal; port?: number }): Promise<BrowserLogin> {
  let ask = { back: '', challenge: '' }
  return signInWithBrowser({
    address: (back, challenge) => {
      ask = { back, challenge }
      return ''
    },
    open: () => remote.sendLink(email, ask.back, ask.challenge),
    patience: EMAIL_PATIENCE_MS, ...options
  })
}
