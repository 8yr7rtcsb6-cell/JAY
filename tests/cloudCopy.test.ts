import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_LIGHT, type Project } from '../src/shared/scene'
import type { CollectionName, MemoryEntry } from '../src/shared/types'
import { createVault } from '../src/main/cloud/vault'
import { parseCredentials } from '../src/main/ipc/cloudCopy'
import { createLibraryStore, type LibraryStore } from '../src/main/memory/store'
import { createCloudCopy, type CloudCopy } from '../src/main/sync/cloudCopy'
import { createRemote, type OutgoingItem, type Remote, type RemoteItem } from '../src/main/sync/remote'
import { plainFile, testSafe, testSeal } from './safe'

const ALL: CollectionName[] = ['memories', 'conversations', 'projects', 'designs', 'councils']
const cleanUp: (() => void)[] = []
afterEach(() => cleanUp.splice(0).forEach((end) => end()))

/** Follows the same rules as `push_library_items` in the migration. */
function fakeCloud(): { rows: Map<string, RemoteItem>; remote: (user?: string) => Remote; before: { push?: () => void } } {
  const rows = new Map<string, RemoteItem>()
  const before: { push?: () => void } = {}
  let revision = 0
  const push = (items: OutgoingItem[]) =>
    items.map(({ kind, id, base, folder, data }) => {
      const known = rows.get(`${kind} ${id}`)
      if (known && known.revision !== base) return { kind, id, revision: known.revision, accepted: false }
      rows.set(`${kind} ${id}`, { kind, id, revision: ++revision, folder, data: structuredClone(data) })
      return { kind, id, revision, accepted: true }
    })
  return {
    rows,
    before,
    remote: (user = 'user') => ({
      account: async () => ({ id: user, email: 'someone@example.com', confirmed: true, remember: true }),
      signIn: async () => ({ known: null, recovery: null }),
      recover: async () => ({ known: null, recovery: null }),
      exchange: async () => ({ known: null, recovery: null }),
      sessions: async () => [],
      endSession: async () => undefined,
      hand: async () => null,
      take: async () => undefined,
      logins: async () => [],
      loginAddress: () => '',
      buy: async () => '',
      manage: async () => '',
      team: async () => ({ team: null, mayMake: false, code: null }),
      hasPaid: async () => false,
      saveChoice: async () => undefined,
      signOut: async () => undefined,
      sendLink: async () => undefined,
      setPassword: async () => undefined,
      signOutEverywhere: async () => undefined,
      pull: async (after) => [...rows.values()].filter((row) => row.revision > after).sort((a, b) => a.revision - b.revision).slice(0, 2),
      push: async (items) => {
        const first = before.push
        delete before.push
        first?.()
        return push(items)
      },
      erase: async () => rows.clear(),
      access: async () => null,
      administer: async () => null,
      claim: async () => null,
      prove: async () => undefined
    })
  }
}

interface Computer extends CloudCopy {
  library: LibraryStore
  save: (name: CollectionName, put: unknown[], remove?: string[]) => Promise<void>
}

let computers = 0
async function computer(remote: Remote, kinds = { list: ALL }): Promise<Computer> {
  const at = await mkdtemp(join(tmpdir(), 'jay-copy-'))
  // Each computer has its own key.
  const library = await createLibraryStore(at, testSafe(at, ++computers))
  cleanUp.push(library.close)
  const copy = createCloudCopy({ remote, library, settings: () => ({ auto: true, kinds: kinds.list }), inTurn: (run) => run(), approve: async () => true, now: Date.now })
  return { ...copy, library, save: (name, put, remove = []) => library.save({ epoch: library.load().epoch, name, put, remove }) }
}

const memory = (id: string, text: string): MemoryEntry => ({ id, text, topic: 'other', createdAt: 1 })
const project = (id: string, name: string, updatedAt = 1): Project => ({ id, name, updatedAt, objects: [], light: DEFAULT_LIGHT })
const texts = ({ library }: Computer): string[] => library.all().memories.map(({ text }) => text).sort()
const names = ({ library }: Computer): string[] => library.all().projects.map(({ name }) => name).sort()

describe('the cloud copy', () => {
  it('brings everything to another computer, with its folder', async () => {
    const cloud = fakeCloud()
    const [a, b] = [await computer(cloud.remote()), await computer(cloud.remote())]
    await a.save('memories', ['one', 'two', 'three'].map((text) => memory(text, text)))
    await a.save('projects', [project('p', 'Robot')])
    a.library.setFolders([{ id: 'f', name: 'Work' }])
    a.library.file([{ kind: 'projects', id: 'p' }], 'f')
    expect((await a.sync()).sent).toBe(4)
    expect((await a.sync()).sent).toBe(0)

    const got = await b.sync()
    expect(got).toMatchObject({ sent: 0, doubled: 0, remove: [] })
    expect(got.put.memories).toHaveLength(3)
    expect(texts(b)).toEqual(['one', 'three', 'two'])
    expect(got.folders.find(({ id }) => id === got.filing['p'])?.name).toBe('Work')
  })

  it('passes changes and deletions on, in both directions', async () => {
    const cloud = fakeCloud()
    const [a, b] = [await computer(cloud.remote()), await computer(cloud.remote())]
    await a.save('memories', [memory('m', 'tea'), memory('n', 'dogs')])
    await a.save('projects', [project('p', 'Robot')])
    await a.sync()
    await b.sync()
    await b.save('memories', [memory('m', 'coffee')], ['n'])
    await b.save('projects', [], ['p'])
    await b.sync()
    // Forgotten means forgotten: nothing of it is left in the cloud.
    expect(cloud.rows.get('memories n')?.data).toBeNull()
    const got = await a.sync()
    expect(got.remove).toEqual(expect.arrayContaining([{ kind: 'memories', id: 'n' }, { kind: 'projects', id: 'p' }]))
    expect(texts(a)).toEqual(['coffee'])
    // A project goes to the bin, where it can be brought back. A memory doesn't.
    expect((await a.library.overview()).bin.map(({ id }) => id)).toEqual(['p'])
    a.library.restore({ kind: 'projects', id: 'p' })
    await a.sync()
    await b.sync()
    expect(names(b)).toEqual(['Robot'])
  })

  it('keeps both when two computers changed the same thing', async () => {
    const cloud = fakeCloud()
    const [a, b] = [await computer(cloud.remote()), await computer(cloud.remote())]
    await a.save('projects', [project('p', 'Robot')])
    await a.sync()
    await b.sync()
    await a.save('projects', [project('p', 'Robot arm', 2)])
    await b.save('projects', [project('p', 'Robot leg', 3)])
    await a.sync()
    expect(await b.sync()).toMatchObject({ doubled: 1 })
    expect(names(b)).toEqual(['Robot arm', 'Robot leg (from this computer)'])
    await a.sync()
    expect(names(a)).toEqual(names(b))
    expect(await b.sync()).toMatchObject({ doubled: 0, sent: 0 })
  })

  it('lets a change win over a deletion', async () => {
    const cloud = fakeCloud()
    const [a, b] = [await computer(cloud.remote()), await computer(cloud.remote())]
    await a.save('projects', [project('p', 'Robot')])
    await a.sync()
    await b.sync()
    await a.save('projects', [], ['p'])
    await b.save('projects', [project('p', 'Better robot', 2)])
    await a.sync()
    await b.sync()
    await a.sync()
    expect([names(a), names(b)]).toEqual([['Better robot'], ['Better robot']])
  })

  it('goes round again when another computer writes in between', async () => {
    const cloud = fakeCloud()
    const a = await computer(cloud.remote())
    await a.save('memories', [memory('m', 'tea')])
    await a.sync()
    await a.save('memories', [memory('m', 'coffee')])
    cloud.before.push = () => cloud.rows.set('memories m', { kind: 'memories', id: 'm', revision: 1000, folder: null, data: memory('m', 'water') })
    expect((await a.sync()).doubled).toBe(1)
    expect(texts(a)).toEqual(['coffee', 'water'])
  })

  it('sends only the kinds the user chose, and fetches the others once they are chosen', async () => {
    const cloud = fakeCloud()
    const kinds: { list: CollectionName[] } = { list: ['projects'] }
    const [a, b] = [await computer(cloud.remote()), await computer(cloud.remote(), kinds)]
    await a.save('memories', [memory('m', 'tea')])
    await a.sync()
    await b.save('memories', [memory('private', 'secret')])
    await b.sync()
    expect(texts(b)).toEqual(['secret'])
    expect(cloud.rows.has('memories private')).toBe(false)
    kinds.list = ALL
    await b.sync()
    expect(texts(b)).toEqual(['secret', 'tea'])
  })

  it('waits with what a newer JAY made, and never drops it', async () => {
    const cloud = fakeCloud()
    cloud.rows.set('projects new', { kind: 'projects', id: 'new', revision: 1, folder: null, data: { id: 'new', shape: 'unknown' } })
    cloud.rows.set('memories m', { kind: 'memories', id: 'm', revision: 2, folder: null, data: memory('m', 'tea') })
    const a = await computer(cloud.remote())
    expect(await a.sync()).toMatchObject({ tooNew: 1 })
    expect(texts(a)).toEqual(['tea'])
    expect(a.library.merge.cursor()).toBe(0)
    expect(await a.sync()).toMatchObject({ tooNew: 1, sent: 0 })
  })

  it('does not undo a backup, and starts afresh for another account', async () => {
    const cloud = fakeCloud()
    const a = await computer(cloud.remote())
    await a.save('memories', [memory('m', 'tea')])
    await a.sync()
    a.library.unsync()
    expect(a.library.merge.cursor()).toBe(0)
    expect(await a.sync()).toMatchObject({ doubled: 0, sent: 0 })
    expect(texts(a)).toEqual(['tea'])
  })

  it('keeps text with odd characters', async () => {
    const cloud = fakeCloud()
    const [a, b] = [await computer(cloud.remote()), await computer(cloud.remote())]
    await a.save('memories', [memory('m', 'a \\u0000 b \0 c 🤖')])
    await a.sync()
    await b.sync()
    expect(texts(b)).toEqual(['a \\u0000 b  c 🤖'])
  })
})

describe('signing in', () => {
  const cipher = { isSecure: async () => true, seal: async (text: string) => Buffer.from(text).reverse(), open: async (sealed: Buffer) => Buffer.from(sealed).reverse().toString() }

  async function service(answer: (path: string) => [number, unknown]) {
    const calls: { path: string; authorization: string | undefined }[] = []
    const server = createServer((request, response) => {
      request.resume().on('end', () => {
        calls.push({ path: request.url ?? '', authorization: request.headers.authorization })
        const [status, body] = answer(request.url ?? '')
        response.writeHead(status).end(JSON.stringify(body))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanUp.push(() => void server.close())
    const file = join(await mkdtemp(join(tmpdir(), 'jay-sign-')), 'cloud-copy.json')
    const allowed = { yes: true }
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const remote = createRemote({ project: { url, key: 'public', service: `${url}/jay` }, vault: await createVault(plainFile(file), cipher, testSeal()), mayConnect: () => allowed.yes })
    return { calls, file, allowed, remote }
  }
  const signedIn = { ok: true, value: { token: 'first-token', account: { id: 'u', email: 'someone@example.com', confirmed: true }, choice: null } }
  const credentials = { email: 'someone@example.com', password: 'correct horse', create: false }

  it('stores the sign-in sealed, never the password, and shows it only to JAY’s server', async () => {
    const { calls, file, remote } = await service((path) => [200, path.endsWith('sign-in') ? signedIn : { ok: true, value: [] }])
    await remote.signIn(credentials)
    await remote.pull(0)
    expect(calls.map(({ path, authorization }) => [path, authorization])).toEqual([['/jay/sign-in', undefined], ['/jay/copy/pull', 'Bearer first-token']])
    expect(await readFile(file, 'utf8')).not.toMatch(/correct horse|first-token/)
  })

  it('explains what went wrong', async () => {
    const answers: [number, unknown][] = [[401, { ok: false, error: 'sign-in' }], [409, { ok: false, error: 'exists' }], [429, { ok: false, error: 'wait', wait: 130 }], [503, 'down'], [200, { ok: true, value: {} }], [400, { ok: false, error: 'toString' }]]
    const { remote } = await service(() => answers.shift() ?? [500, null])
    for (const words of ['don’t match', 'already an account', 'Wait 3 minutes', 'HTTP 503', 'doesn’t understand', 'refused']) await expect(remote.signIn(credentials)).rejects.toThrow(words)
  })

  it('signs out when the sign-in was revoked, but not when the service is down', async () => {
    let answer: [number, unknown] = [200, signedIn]
    const { remote } = await service(() => answer)
    await remote.signIn(credentials)
    answer = [500, { ok: false, error: 'server' }]
    await expect(remote.pull(0)).rejects.toThrow('nothing was changed')
    expect(await remote.account()).not.toBeNull()
    answer = [401, { ok: false, error: 'session' }]
    await expect(remote.pull(0)).rejects.toThrow('Sign in again')
    expect(await remote.account()).toBeNull()
  })

  it('sends nothing in local-only mode', async () => {
    const { calls, allowed, remote } = await service(() => [200, signedIn])
    allowed.yes = false
    await expect(remote.signIn(credentials)).rejects.toThrow('Local-only mode')
    expect(calls).toEqual([])
  })

  it('checks what the window sends', () => {
    expect(parseCredentials({ email: ' a@b.c ', password: 'quiet marble lantern', create: true })).toEqual({ email: 'a@b.c', password: 'quiet marble lantern', create: true })
    expect(() => parseCredentials({ email: 'nobody', password: '12345678' })).toThrow('email')
    expect(() => parseCredentials({ email: 'a@b.c', password: 'short', create: true })).toThrow('at least 12')
    expect(() => parseCredentials({ email: 'a@b.c' })).toThrow('Invalid')
  })
})
