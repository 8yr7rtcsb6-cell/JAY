/**
 * Runs the built web page on this computer: `npm run web`, then http://localhost:8788. It is the same code as online.
 * To offer it to others from a server of your own, put something with HTTPS in front that sets `x-forwarded-proto` and
 * `x-forwarded-for`, and set JAY_BEHIND_PROXY=1.
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'

const root = resolve('dist/web')
if (!existsSync(join(root, '_worker.js'))) throw new Error('Run `npm run build:web` first.')
const { default: worker } = await import(pathToFileURL(join(root, '_worker.js')).href)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const isBehind = process.env.JAY_BEHIND_PROXY === '1'
const port = Number(process.env.PORT ?? 8788)

const ASSETS = {
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname)
    const file = normalize(join(root, path === '/' ? 'index.html' : path))
    const type = TYPES[extname(file)]
    if (!type || !file.startsWith(root + sep) || file.endsWith('_worker.js') || !existsSync(file) || !statSync(file).isFile()) return new Response('Not here', { status: 404 })
    return new Response(Readable.toWeb(createReadStream(file)), { headers: { 'content-type': type } })
  }
}

createServer(async (incoming, outgoing) => {
  try {
    const headers = new Headers()
    for (const [name, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(name, value)
    const forwarded = isBehind ? headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() : null
    headers.set('cf-connecting-ip', forwarded || incoming.socket.remoteAddress || '')
    const scheme = isBehind ? 'https' : 'http'
    const body = incoming.method === 'GET' || incoming.method === 'HEAD' ? null : Readable.toWeb(incoming)
    const request = new Request(`${scheme}://${incoming.headers.host}${incoming.url}`, { method: incoming.method, headers, body, duplex: 'half' })
    const answer = await worker.fetch(request, { ASSETS, JAY_GATEWAY_KEY: process.env.JAY_GATEWAY_KEY, JAY_SERVICE: process.env.JAY_SERVICE })
    const cookies = answer.headers.getSetCookie()
    outgoing.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...(cookies.length > 0 ? { 'set-cookie': cookies } : {}) })
    if (answer.body) Readable.fromWeb(answer.body).pipe(outgoing)
    else outgoing.end()
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(400)
    outgoing.end()
  }
}).listen(port, isBehind ? undefined : '127.0.0.1', () => console.log(`JAY’s web page: http://localhost:${port}`))
