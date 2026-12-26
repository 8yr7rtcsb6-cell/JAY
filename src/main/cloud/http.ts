import { isRecord } from '../services/guards'
import { ProviderError } from '../assistant/providers/types'
import { brokenOff, httpError, unreachable } from './errors'

/** Error bodies are `{error: {message}}`, `{error: "…"}`, `{message: "…"}`, `{detail: "…"}` or a list of the first. */
export function errorDetail(body: unknown): string {
  const value: unknown = Array.isArray(body) ? body[0] : body
  if (!isRecord(value)) return ''
  const { error, message, detail } = value
  if (typeof error === 'string') return error
  if (isRecord(error) && typeof error['message'] === 'string') return error['message']
  if (typeof message === 'string') return message
  return typeof detail === 'string' ? detail : ''
}

/** How a service is called. The app passes the browser's network, and tests use Node's. */
export type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Looked up at each call, so a test can put its own in place. */
export const nodeFetch: Fetch = (url, init) => globalThis.fetch(url, init)

interface Options {
  fetch: Fetch
  /** Provider name for messages. */
  name: string
  key: string
  headers: Record<string, string>
  signal: AbortSignal
  body?: object
}

/** What the browser's network says when it never had a connection. */
const UNSENT =
  /^ERR_(NAME_|ADDRESS_|INTERNET_DISCONNECTED|CONNECTION_(REFUSED|TIMED_OUT|FAILED)|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED)/

/** Reads why `fetch` failed. `unsent` means no connection was made, so the service never saw the request. */
export function readFailure(error: unknown): { code: string; unsent: boolean } {
  const browser = error instanceof Error ? /^net::(ERR_[A-Z0-9_]{3,60})$/.exec(error.message)?.[1] : undefined
  if (browser) return { code: browser, unsent: UNSENT.test(browser) }
  const cause: unknown = error instanceof Error ? error.cause : null
  if (!isRecord(cause)) return { code: '', unsent: false }
  const code = typeof cause['code'] === 'string' && /^[A-Z_]{3,40}$/.test(cause['code']) ? cause['code'] : ''
  const unsent =
    cause instanceof AggregateError ||
    cause['syscall'] === 'connect' ||
    cause['syscall'] === 'getaddrinfo' ||
    code === 'UND_ERR_CONNECT_TIMEOUT'
  return { code, unsent }
}

/** Tries a second time when there was no connection. JAY never repeats a request that was sent, because it may cost money. Chromium does so once itself, when a connection it kept open turns out to be dead. */
async function fetchTwice(fetch: Fetch, url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (signal.aborted || !readFailure(error).unsent) throw error
    return fetch(url, init)
  }
}

/** Calls a provider and turns every failure into a message without the key in it. */
export async function request(url: string, options: Options): Promise<Response> {
  const { name, key, headers, signal, body } = options
  let response: Response
  try {
    response = await fetchTwice(options.fetch, url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal,
      // A redirect could carry the key to another server.
      redirect: 'error'
    }, signal)
  } catch (error) {
    if (signal.aborted) throw signal.reason
    throw unreachable(name, readFailure(error).code)
  }
  if (response.ok) return response
  const text = await response.text().catch(() => '')
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    // Not JSON, usually a proxy's error page. The status says enough.
  }
  throw httpError(name, response.status, errorDetail(parsed), key)
}

/** Yields the data of each server-sent event. Chunks can split anywhere. */
async function* parseSse(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder()
  let buffer = ''
  const parse = function* (lines: string[]): Generator<unknown> {
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data && data !== '[DONE]') yield JSON.parse(data)
    }
  }
  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    yield* parse(lines)
  }
  yield* parse([buffer + decoder.decode()])
}

/** The same, with every fault on the way as a message that the user can read. */
export async function* readSse(chunks: AsyncIterable<Uint8Array>, { name, signal }: Pick<Options, 'name' | 'signal'>): AsyncGenerator<unknown> {
  try {
    yield* parseSse(chunks)
  } catch (error) {
    if (signal.aborted || error instanceof ProviderError) throw error
    throw brokenOff(name)
  }
}
