import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo, LookupFunction } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSend, createSkillWeb } from '../src/main/skills/web'
import { isSkillSite } from '../src/shared/skills'

/** A real server with a real certificate, made for this run only. */
const folder = mkdtempSync(join(tmpdir(), 'jay-web-'))
const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')]
const none = new AbortController().signal
let server: Server
let port = 0

beforeAll(async () => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=api.x.dev', '-addext', 'subjectAltName=DNS:api.x.dev', '-keyout', key, '-out', cert], { stdio: 'ignore' })
  server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    if (request.url === '/large') return void response.end(Buffer.alloc(6 * 1024 * 1024))
    let body = ''
    request.on('data', (part: Buffer) => (body += part.toString()))
    request.on('end', () => {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ method: request.method, host: request.headers.host, agent: request.headers['user-agent'], cookie: request.headers.cookie, body }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => {
  server.close()
  rmSync(folder, { recursive: true, force: true })
})

/** Leads the approved name to the test server, as DNS would. */
const here: LookupFunction = (_host, options, done) => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4))
const at = (path: string): URL => new URL(`https://api.x.dev:${port}${path}`)
const ask = { method: 'GET', headers: {}, body: null, signal: none }

describe('a skill’s way to the internet, with a real connection', () => {
  it('sends a request and reads the answer', async () => {
    const send = createSend(here, readFileSync(cert, 'utf8'))
    const answer = await send(at('/v'), { ...ask, method: 'POST', body: Buffer.from('é=1') })
    expect(answer).toMatchObject({ status: 200, type: 'application/json', location: null })
    expect(JSON.parse(Buffer.from(answer.body).toString())).toEqual({ method: 'POST', host: `api.x.dev:${port}`, agent: 'JAY', body: 'é=1' })
    await expect(send(at('/large'), ask)).rejects.toThrow('too large')
  })
  it('trusts no certificate it doesn’t know', async () => {
    await expect(createSend(here)(at('/v'), ask)).rejects.toThrow('can’t be reached')
  })
  it('refuses a name that leads into this computer or the home network', async () => {
    await expect(createSend()(new URL(`https://localhost:${port}/v`), ask)).rejects.toThrow('private network')
    // An address in place of a name is never looked up, so it must not become a site at all.
    for (const site of ['127.0.0.1', '192.168.1.1', '0x7f.1', '2130706433', '[::1]', 'localhost', 'router.local', '*.x.dev']) expect(isSkillSite(site), site).toBe(false)
    const { web } = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => false, send: createSend() })
    await expect(web({ url: 'https://2130706433/', method: 'GET', headers: {}, body: null })).rejects.toThrow('may not contact 127.0.0.1')
  })
})
