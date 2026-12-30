import { protocol, type Session } from 'electron'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'

const SCHEME = 'jay-app'
const HOST = 'window'
export const PAGE = `${SCHEME}://${HOST}/index.html`

const POLICY = [
  "default-src 'none'",
  // WebAssembly only, for hand tracking and physics. It doesn't allow eval.
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  // Files that come with the app, and imported models from memory. The main process blocks
  // everything else as well, see window.ts.
  "connect-src 'self' blob: data:",
  "style-src 'self'",
  // React sets widths and colours on elements. Style sheets from a script stay forbidden.
  "style-src-attr 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

export const HEADERS = {
  'Content-Security-Policy': POLICY,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(self), fullscreen=(self), clipboard-write=(self), geolocation=(), usb=(), serial=(), hid=(), midi=(), payment=(), display-capture=(), clipboard-read=()',
  'Cache-Control': 'no-store'
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.task': 'application/octet-stream'
}

/**
 * Has to run before the app is ready. With an address of its own the window isn't a `file:` page,
 * which could read any file on this computer.
 */
export function claimScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])
}

/** The file behind an address, or null when it isn't one of the window's own. */
export function fileFor(url: string, root: string): { path: string; type: string } | null {
  let address: URL
  let path: string
  try {
    address = new URL(url)
    path = decodeURIComponent(address.pathname)
  } catch {
    return null
  }
  if (address.protocol !== `${SCHEME}:` || address.host !== HOST || path.includes('\0') || path.includes('\\')) return null
  const file = normalize(join(root, path))
  const type = TYPES[extname(file)]
  return type && file.startsWith(root + sep) ? { path: file, type } : null
}

/** `isGenuine` says whether a file is still the one that was released. */
export function servePage(session: Session, root: string, isGenuine: (path: string, content: Uint8Array) => boolean = () => true): void {
  session.protocol.handle(SCHEME, async ({ url, method }) => {
    const file = method === 'GET' ? fileFor(url, normalize(root)) : null
    const content = file && (await readFile(file.path).catch(() => null))
    if (!file || !content || !isGenuine(file.path, content)) return new Response(null, { status: 404, headers: HEADERS })
    return new Response(new Uint8Array(content), { headers: { ...HEADERS, 'Content-Type': file.type } })
  })
}
