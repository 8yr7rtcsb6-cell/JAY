import { createHash, randomBytes } from 'node:crypto'
import { lookup } from 'node:dns'
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { ForgeError } from './gcode'

/** The user’s own network: this computer, private ranges, and the range that home VPNs use. */
const OWN = new BlockList()
for (const [net, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10]] as const) {
  OWN.addSubnet(net, bits, 'ipv4')
}
OWN.addAddress('::1', 'ipv6')
OWN.addSubnet('fc00::', 7, 'ipv6')
OWN.addSubnet('fe80::', 10, 'ipv6')

export const isOwnNetwork = (address: string): boolean => {
  const version = isIP(address)
  return version !== 0 && OWN.check(address, version === 4 ? 'ipv4' : 'ipv6')
}

const ELSEWHERE = 'This address isn’t on your own network. Machines should never be open to the internet, so JAY doesn’t contact them there.'

/** Looks a name up and refuses it when it leads out of the user’s network, whatever the name promises. */
export const ownLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, '', 4)
    const [first] = found
    if (!first || !found.every(({ address }) => isOwnNetwork(address))) return done(new ForgeError(ELSEWHERE), '', 4)
    if (options.all) return done(null, found)
    done(null, first.address, first.family)
  })
}

/** A clean address, or what is wrong with it. */
export function parseAddress(value: string): URL {
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(value.trim()) ? value.trim() : `http://${value.trim()}`)
  } catch {
    throw new ForgeError('This isn’t an address. It looks like http://192.168.1.40')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ForgeError('The address has to start with http:// or https://')
  if (url.username || url.password) throw new ForgeError('Leave the name and password out of the address.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !isOwnNetwork(host)) throw new ForgeError(ELSEWHERE)
  return url
}

export interface HttpRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  headers?: Record<string, string>
  body?: Uint8Array | string
  seconds?: number
  most?: number
  /** Ends the answer early, for streams that never end. */
  until?: (sofar: Buffer) => boolean
  signal?: AbortSignal | undefined
}
export interface HttpAnswer {
  status: number
  headers: IncomingMessage['headers']
  body: Buffer
}
export type Http = (url: URL, request?: HttpRequest) => Promise<HttpAnswer>

const REASONS: Record<string, string> = {
  ECONNREFUSED: 'Nothing is answering at this address.',
  EHOSTUNREACH: 'The machine can’t be reached. Is it switched on?',
  ENETUNREACH: 'The machine can’t be reached. Is it switched on?',
  ENOTFOUND: 'There is no machine with this name on your network.',
  EAI_AGAIN: 'There is no machine with this name on your network.',
  ETIMEDOUT: 'The machine doesn’t answer.',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'The machine’s certificate can’t be checked. Use its http:// address instead.',
  SELF_SIGNED_CERT_IN_CHAIN: 'The machine’s certificate can’t be checked. Use its http:// address instead.'
}
/** Only the kind of fault. Raw messages can contain addresses with passwords in them. */
export const reasonOf = (error: unknown): ForgeError =>
  error instanceof ForgeError
    ? error
    : new ForgeError(REASONS[(error as NodeJS.ErrnoException).code ?? ''] ?? 'The connection to the machine broke off.')

/** One request to a machine. It follows no redirects and leaves the user’s network under no circumstances. */
export const http: Http = (url, { method = 'GET', headers = {}, body, seconds = 6, most = 8 * 1024 * 1024, until, signal } = {}) =>
  new Promise((resolve, reject) => {
    const options: RequestOptions = {
      method,
      lookup: ownLookup,
      agent: false,
      headers: { ...headers, ...(body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(body)) }) },
      ...(signal ? { signal } : {})
    }
    const fail = (error: unknown): void => {
      clearTimeout(timer)
      call.destroy()
      reject(reasonOf(error))
    }
    let call: ReturnType<typeof httpRequest>
    const timer = setTimeout(() => fail(new ForgeError('The machine doesn’t answer.')), seconds * 1000)
    try {
      parseAddress(url.href)
      call = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options, (response) => {
        const parts: Buffer[] = []
        let size = 0
        const finish = (): void => {
          clearTimeout(timer)
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts) })
        }
        response.on('data', (part: Buffer) => {
          parts.push(part)
          size += part.length
          if (size > most) return fail(new ForgeError('The machine’s answer is far too long.'))
          if (until?.(Buffer.concat(parts))) {
            finish()
            call.destroy()
          }
        })
        response.on('end', finish)
        response.on('error', fail)
      })
    } catch (error) {
      clearTimeout(timer)
      return reject(reasonOf(error))
    }
    call.on('error', fail)
    call.end(body)
  })

/** A form with one file. Built by hand because its exact length has to be known. */
export function formOf(fields: Record<string, string>, name: string, file: Uint8Array): { type: string; body: Buffer } {
  const edge = `----jay${randomBytes(16).toString('hex')}`
  const parts = Object.entries(fields).map(([field, value]) => `--${edge}\r\nContent-Disposition: form-data; name="${field}"\r\n\r\n${value}\r\n`)
  return {
    type: `multipart/form-data; boundary=${edge}`,
    body: Buffer.concat([
      Buffer.from(`${parts.join('')}--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${edge}--\r\n`)
    ])
  }
}

const md5 = (text: string): string => createHash('md5').update(text).digest('hex')

/** The answer to a digest challenge (RFC 7616), which PrusaLink asks for. The password itself is never sent. */
export function digest(challenge: string, { method, path, user, password, nonce }: { method: string; path: string; user: string; password: string; nonce: string }): string | null {
  if (!/^digest /i.test(challenge)) return null
  const given = Object.fromEntries([...challenge.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)].map(([, name = '', quoted, bare]) => [name.toLowerCase(), quoted ?? bare ?? '']))
  const { realm = '', nonce: theirs = '', opaque, algorithm = 'MD5' } = given
  if (algorithm.toUpperCase() !== 'MD5') return null
  const qop = (given['qop'] ?? '').split(',').some((entry) => entry.trim() === 'auth')
  const secret = md5(`${user}:${realm}:${password}`)
  const target = md5(`${method}:${path}`)
  const response = md5(qop ? `${secret}:${theirs}:00000001:${nonce}:auth:${target}` : `${secret}:${theirs}:${target}`)
  return `Digest username="${user}", realm="${realm}", nonce="${theirs}", uri="${path}", response="${response}"${qop ? `, qop=auth, nc=00000001, cnonce="${nonce}"` : ''}${opaque === undefined ? '' : `, opaque="${opaque}"`}`
}
