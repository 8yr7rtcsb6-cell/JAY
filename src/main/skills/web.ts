import { lookup } from 'node:dns'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { LOCAL_ONLY } from '@shared/endpoint'
import type { WebAnswer, WebRequest } from './engine'

const MOST_REQUESTS = 20
const MOST_BYTES = 5 * 1024 * 1024
const SECONDS = 15
const REDIRECTS = 3
const METHODS = ['GET', 'POST', 'HEAD']
/** What a skill may say about itself. Cookies and logins are not among them, because it has no secrets to send. */
const HEADERS = ['accept', 'accept-language', 'content-type', 'x-requested-with']

/** Everything that isn't the public internet, so that an approved name can't lead to a router or a printer. */
const CLOSED = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const) CLOSED.addSubnet(net, bits, 'ipv4')
const OPEN_V6 = new BlockList()
OPEN_V6.addSubnet('2000::', 3, 'ipv6')
const CLOSED_V6 = new BlockList()
// Ranges that wrap an IPv4 address, and one for documentation.
for (const [net, bits] of [['2002::', 16], ['2001::', 32], ['2001:db8::', 32]] as const) CLOSED_V6.addSubnet(net, bits, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const version = isIP(address)
  if (version === 4) return !CLOSED.check(address, 'ipv4')
  return version === 6 && OPEN_V6.check(address, 'ipv6') && !CLOSED_V6.check(address, 'ipv6')
}

/** Checks the address that is really used, so a name can't change its mind between the check and the call. */
export const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, '', 4)
    const [first] = found
    if (!first || !found.every(({ address }) => isPublicAddress(address))) return done(new Error('This website leads into a private network, so JAY didn’t contact it.'), '', 4)
    if (options.all) return done(null, found)
    done(null, first.address, first.family)
  })
}

export type Send = (url: URL, request: { method: string; headers: Record<string, string>; body: Uint8Array | null; signal: AbortSignal | undefined }) => Promise<WebAnswer & { location: string | null }>

/** `lookup` decides which addresses are allowed, and `ca` is for tests. */
export const createSend = (find: LookupFunction = publicLookup, ca?: string): Send => (url, { method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    const fail = (message: string): void => {
      clearTimeout(timer)
      call.destroy()
      reject(new Error(message))
    }
    const call = httpsRequest(url, { method, headers: { 'user-agent': 'JAY', ...headers, ...(body ? { 'content-length': String(body.length) } : {}) }, lookup: find, ...(ca ? { ca } : {}), ...(signal ? { signal } : {}) }, (response) => {
      const parts: Buffer[] = []
      let size = 0
      response.on('data', (part: Buffer) => {
        size += part.length
        if (size > MOST_BYTES) return fail('The website’s answer is too large.')
        parts.push(part)
      })
      response.on('end', () => {
        clearTimeout(timer)
        resolve({ status: response.statusCode ?? 0, type: response.headers['content-type'] ?? '', location: response.headers.location ?? null, body: Buffer.concat(parts) })
      })
      response.on('error', () => fail('The connection to the website broke off.'))
    })
    const timer = setTimeout(() => fail('The website doesn’t answer.'), SECONDS * 1000)
    call.on('error', (error) => fail(/private network/.test(error.message) ? error.message : 'The website can’t be reached.'))
    call.end(body ?? undefined)
  })

interface Options {
  /** Exactly the names the user approved. */
  sites: string[]
  localOnly: () => boolean
  send: Send
  signal?: AbortSignal | undefined
}

/** The only way from a skill to the internet. It belongs to one run and counts what that run does. */
export function createSkillWeb({ sites, localOnly, send, signal }: Options): { web: (request: WebRequest) => Promise<WebAnswer>; contacted: () => string[] } {
  const contacted = new Set<string>()
  let count = 0
  const check = (address: string): URL => {
    if (!URL.canParse(address)) throw new Error(`"${address.slice(0, 100)}" isn’t a web address.`)
    const url = new URL(address)
    if (url.protocol !== 'https:') throw new Error('Skills only use https:// addresses.')
    if (url.username || url.password || (url.port && url.port !== '443')) throw new Error('This kind of address isn’t allowed for skills.')
    if (!sites.includes(url.hostname)) throw new Error(`This skill may not contact ${url.hostname}. ${sites.length > 0 ? `Allowed: ${sites.join(', ')}.` : 'It has no website on its card.'}`)
    return url
  }
  return {
    contacted: () => [...contacted],
    async web({ url: address, method, headers, body }) {
      if (localOnly()) throw new Error(LOCAL_ONLY)
      if (!METHODS.includes(method)) throw new Error(`Skills can’t use ${method.slice(0, 20)} requests.`)
      let url = check(address)
      const kept = Object.fromEntries(Object.entries(headers).filter(([name, value]) => HEADERS.includes(name.toLowerCase()) && !/[\r\n]/.test(value)))
      for (let step = 0; step <= REDIRECTS; step++) {
        if (++count > MOST_REQUESTS) throw new Error(`A skill can make at most ${MOST_REQUESTS} requests per run.`)
        contacted.add(url.hostname)
        const answer = await send(url, { method: step === 0 ? method : 'GET', headers: kept, body: step === 0 ? body : null, signal })
        if (![301, 302, 303, 307, 308].includes(answer.status) || !answer.location) return answer
        // An approved site must not pass anything on to one that isn't.
        url = check(new URL(answer.location, url).href)
      }
      throw new Error('The website sends JAY in circles.')
    }
  }
}
