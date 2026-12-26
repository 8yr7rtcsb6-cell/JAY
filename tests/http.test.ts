import { createServer } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nodeFetch, request } from '../src/main/cloud/http'

const options = { fetch: nodeFetch, name: 'Gemini', key: 'k', headers: {}, signal: new AbortController().signal, body: {} }
const failure = (cause: object): TypeError => new TypeError('fetch failed', { cause })

afterEach(() => vi.unstubAllGlobals())

describe('a service that can’t be reached', () => {
  it('is tried again when no connection was made', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(failure(Object.assign(new AggregateError([]), { code: 'ETIMEDOUT' })))
      .mockResolvedValueOnce(new Response('ok'))
    vi.stubGlobal('fetch', fetch)
    expect(await (await request('https://x.test', options)).text()).toBe('ok')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('never gets a request twice that may have arrived', async () => {
    const fetch = vi.fn().mockRejectedValue(failure(Object.assign(new Error(), { code: 'ECONNRESET', syscall: 'read' })))
    vi.stubGlobal('fetch', fetch)
    await expect(request('https://x.test', options)).rejects.toThrow('try again. (ECONNRESET)')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('is tried again when the browser’s network had no connection either', async () => {
    const down = vi.fn().mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))
    await expect(request('https://x.test', { ...options, fetch: down })).rejects.toThrow('(ERR_INTERNET_DISCONNECTED)')
    expect(down).toHaveBeenCalledTimes(2)
    const cut = vi.fn().mockRejectedValue(new Error('net::ERR_CONNECTION_RESET'))
    await expect(request('https://x.test', { ...options, fetch: cut })).rejects.toThrow('(ERR_CONNECTION_RESET)')
    expect(cut).toHaveBeenCalledTimes(1)
  })

  it('is recognised in the real errors of fetch', async () => {
    const server = createServer().listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    await new Promise((resolve) => server.close(resolve))
    const real = globalThis.fetch
    const spy = vi.fn((...input: Parameters<typeof real>) => real(...input))
    vi.stubGlobal('fetch', spy)
    await expect(request(`http://127.0.0.1:${port}`, options)).rejects.toThrow('(ECONNREFUSED)')
    expect(spy).toHaveBeenCalledTimes(2)
  })
})
