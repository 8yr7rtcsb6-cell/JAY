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

interface Options {
  /** Provider name for messages. */
  name: string
  key: string
  headers: Record<string, string>
  signal: AbortSignal
  body?: object
}

/** Reads why `fetch` failed. `unsent` means no connection was made, so the service never saw the request. */
function readFailure(error: unknown): { code: string; unsent: boolean } {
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

/** Tries a second time when there was no connection. A request that was sent is never repeated, because it may cost money. */
async function fetchTwice(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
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
    response = await fetchTwice(url, {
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
