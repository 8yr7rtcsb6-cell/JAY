import { generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateView } from '@shared/update'
import { createUpdates, hash, isNewer, openRelease, PURPOSE, type Updates } from '../launcher/updates.cjs'
import type { Fetch } from '../src/main/cloud/http'
import { createUpdater, type Updater } from '../src/main/update/service'

const pair = generateKeyPairSync('ed25519')
const stranger = generateKeyPairSync('ed25519')
const KEY = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const BASE = hash('electron and packages')
const PLACE = 'https://example.test/releases'
const INSTALLED = { version: '0.5.0', base: BASE }

let home = ''
let server: Map<string, Buffer>
let asked: string[]
let localOnly = false
const folder = (): string => join(home, 'updates')
const program = (): string => join(home, 'program')
const put = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const launcher = (installed = INSTALLED): Updates => createUpdates({ folder: folder(), installed, key: KEY, now: () => 7 })

type Files = Record<string, string>
const filesOf = (name: string): Files => ({ 'out/main/index.js': `main ${name}`, 'out/preload/index.js': 'preload', 'out/renderer/index.html': `page ${name}`, 'out/renderer/assets/hands.wasm': 'large and always the same' })
const seal = (signed: string, by = pair.privateKey, purpose = PURPOSE): string => JSON.stringify({ signed, signature: sign(null, Buffer.from(purpose + signed), by).toString('base64') })

/** Puts a release on the server, the way scripts/release.mjs makes it. */
function publish(version: string, { files = filesOf(version), base = BASE, by = pair.privateKey, damage = false } = {}): string {
  const large = Object.entries(files).filter(([path]) => path.endsWith('.wasm')).map((entry) => [entry])
  const parts = [...large, Object.entries(files).filter(([path]) => !path.endsWith('.wasm'))].map((group) => {
    const packed = brotliCompressSync(Buffer.from(group.map(([, text]) => text).join('')))
    const name = `part-${hash(packed).slice(0, 16)}.br`
    server.set(`${PLACE}/download/v${version}/${name}`, damage ? Buffer.from(packed).fill(1, 3, 5) : packed)
    return { name, size: packed.length, sha256: hash(packed), files: group.map(([path, text]) => ({ path, size: Buffer.byteLength(text), sha256: hash(text) })) }
  })
  const list = seal(JSON.stringify({ version, base, at: 5, notes: `About ${version}`, parts }), by)
  server.set(`${PLACE}/latest/download/update.json`, Buffer.from(list))
  return list
}

const restart = vi.fn(() => Promise.resolve())
let seen: UpdateView[]
const fetch: Fetch = async (url, init) => {
  asked.push(String(url))
  init?.signal?.throwIfAborted()
  const content = server.get(String(url))
  return content ? new Response(new Uint8Array(content)) : new Response(null, { status: 404 })
}
const updater = (patch: Partial<Parameters<typeof createUpdater>[0]> = {}): Updater =>
  createUpdater({ updates: launcher(), fetch, address: PLACE, key: KEY, installed: INSTALLED, version: '0.5.0', program: program(), isLocalOnly: () => localOnly, emit: (view) => seen.push(view), restart, now: () => 9, ...patch })
/** Fetches a version and says yes to it. */
async function install(version: string): Promise<void> {
  publish(version)
  const service = updater()
  expect((await service.look()).phase).toBe('ready')
  await service.install()
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'jay-update-'))
  server = new Map()
  asked = []
  seen = []
  localOnly = false
  restart.mockClear()
  for (const [path, text] of Object.entries(filesOf('0.5.0'))) put(join(program(), path), text)
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('looking for a new version', () => {
  it('fetches only what changed, checks it, and changes nothing before a yes', async () => {
    publish('0.5.1')
    const service = updater()
    const view = await service.look()
    expect(view).toMatchObject({ phase: 'ready', latest: '0.5.1', notes: 'About 0.5.1', problem: null, lookedAt: 9 })
    expect(view.got).toBe(view.size)
    // The list and one part. The large file came from the version that is here.
    expect(asked).toHaveLength(2)
    expect(readFileSync(join(folder(), '0.5.1/out/renderer/assets/hands.wasm'), 'utf8')).toBe('large and always the same')
    expect(launcher().begin()).toBeNull()
    expect(restart).not.toHaveBeenCalled()

    await service.install()
    expect(restart).toHaveBeenCalledOnce()
    expect(launcher().begin()).toMatchObject({ version: '0.5.1', root: join(folder(), '0.5.1') })
  })
  it('doesn’t fetch the same version twice', async () => {
    publish('0.5.1')
    await updater().look()
    asked = []
    expect((await updater().look()).phase).toBe('ready')
    expect(asked).toHaveLength(1)
  })
  it('asks nobody in local-only mode, and stops when it is switched on halfway', async () => {
    publish('0.5.1')
    localOnly = true
    expect((await updater().look()).phase).toBe('none')
    expect(asked).toEqual([])
    localOnly = false
    const service = updater({ fetch: async (url, init) => {
      if (String(url).endsWith('.br')) service.cancel()
      return fetch(url, init)
    } })
    expect((await service.look()).phase).toBe('none')
    expect(existsSync(join(folder(), '0.5.1'))).toBe(false)
  })
  it('is content with the version it has, and never goes to an older one', async () => {
    for (const version of ['0.5.0', '0.4.9']) {
      publish(version)
      expect(await updater().look()).toMatchObject({ phase: 'none', latest: null, problem: null })
    }
    expect(['0.10.0', '0.9.9', '1.0.0', '0.5.0'].map((version) => isNewer(version, '0.9.9'))).toEqual([true, false, true, false])
  })
  it('sends people to the installer when Electron or a package changed', async () => {
    publish('0.6.0', { base: hash('a newer Electron') })
    expect(await updater().look()).toMatchObject({ phase: 'installer', latest: '0.6.0', page: `${PLACE}/latest` })
    expect(asked).toHaveLength(1)
  })
  it('says so when it can’t work, instead of pretending', async () => {
    const [fromSource, nowhere] = [updater({ installed: null }), updater({ address: '' })]
    expect((await fromSource.look()).unable).toContain('source')
    expect((await nowhere.look()).unable).toContain('doesn’t know')
    expect(asked).toEqual([])
    expect((await updater({ fetch: () => Promise.reject(new Error('offline')) }).look()).problem).toContain('couldn’t reach')
    expect((await updater().look()).problem).toContain('no released version')
  })
})

describe('an update that isn’t JAY’s', () => {
  it('is refused when somebody else signed it, or it was changed', async () => {
    publish('0.5.1', { by: stranger.privateKey })
    expect(await updater().look()).toMatchObject({ phase: 'none', problem: expect.stringContaining('isn’t signed') as string })
    const list = JSON.parse(publish('0.5.1')) as { signed: string; signature: string }
    expect(() => openRelease(JSON.stringify({ ...list, signed: list.signed.replace('0.5.1', '0.5.2') }), KEY)).toThrow('signature')
    expect(() => openRelease(seal(list.signed, pair.privateKey, 'something else\n'), KEY)).toThrow('signature')
    expect(() => openRelease(JSON.stringify(list), '')).toThrow()
    expect(openRelease(JSON.stringify(list), KEY).version).toBe('0.5.1')
  })
  it('is thrown away when a part is damaged', async () => {
    publish('0.5.1', { damage: true })
    expect(await updater().look()).toMatchObject({ phase: 'none', problem: expect.stringContaining('damaged') as string })
    expect(existsSync(join(folder(), '0.5.1'))).toBe(false)
  })
  it('never writes outside of its folder, even with the right signature', () => {
    for (const path of ['out/../../x', '/etc/x', 'src/a.js', 'out/main/../../x', 'out\\main\\x', 'out/main/', 'out/.hidden', 'out/a./b', 'out/a:b', 'OUT/MAIN/INDEX.JS']) {
      expect(() => publishAndOpen({ ...filesOf('a'), [path]: 'x' }), path).toThrow()
    }
    expect(() => publishAndOpen({ ...filesOf('a'), 'out/Main/index.js': 'x' })).toThrow('Not a file')
    expect(() => publishAndOpen({ 'out/main/index.js': 'x' })).toThrow('complete')
  })
  const publishAndOpen = (files: Files): unknown => openRelease(publish('0.5.1', { files }), KEY)
})

describe('starting with an update', () => {
  it('goes back by itself when the new version doesn’t start twice, and says so', async () => {
    await install('0.5.1')
    expect(launcher().begin()?.version).toBe('0.5.1')
    expect(launcher().begin()?.version).toBe('0.5.1')
    expect(launcher().begin()).toBeNull()
    expect(launcher().state().last).toEqual({ from: '0.5.1', to: '0.5.0', at: 7 })
    // It isn't offered again, but the next one is.
    expect(await updater().look()).toMatchObject({ phase: 'none', wentBack: { from: '0.5.1', to: '0.5.0' }, problem: expect.stringContaining('didn’t work') as string })
    publish('0.5.2')
    expect((await updater().look()).phase).toBe('ready')
  })
  it('goes back to the update before it, when there was one', async () => {
    await install('0.5.1')
    launcher().begin()
    launcher().healthy()
    await install('0.5.2')
    for (let start = 0; start < 2; start++) expect(launcher().begin()?.version).toBe('0.5.2')
    expect(launcher().begin()?.version).toBe('0.5.1')
    // And from there to the installed one, never in circles.
    for (let start = 0; start < 2; start++) launcher().begin()
    for (let start = 0; start < 5; start++) expect(launcher().begin()).toBeNull()
  })
  it('counts neither a closed JAY nor a start that worked', async () => {
    await install('0.5.1')
    for (let start = 0; start < 6; start++) {
      expect(launcher().begin()?.version).toBe('0.5.1')
      if (start % 2) launcher().ended()
      else launcher().healthy()
    }
  })
  it('loads nothing that was changed on the disk', async () => {
    await install('0.5.1')
    put(join(folder(), '0.5.1/out/main/index.js'), 'planted')
    expect(launcher().begin()).toBeNull()
    expect(launcher().state().bad).toEqual(['0.5.1'])
  })
  it('hands on the checksums of the window’s files, which are checked when they are read', async () => {
    await install('0.5.1')
    const root = launcher().begin()?.root ?? ''
    expect(launcher().running(root)?.sums.get('out/renderer/index.html')).toBe(hash('page 0.5.1'))
    expect(launcher().running(program())).toBeNull()
  })
  it('gives way to a newer installer, and to one with another Electron', async () => {
    await install('0.5.1')
    expect(launcher({ version: '0.5.1', base: hash('other') }).begin()).toBeNull()
    expect(launcher().state().use).toBeNull()
    await install('0.5.2')
    expect(launcher({ version: '0.5.0', base: hash('other') }).begin()).toBeNull()
  })
  it('keeps the version before, and clears away older ones', async () => {
    for (const version of ['0.5.1', '0.5.2', '0.5.3']) {
      await install(version)
      launcher().begin()
      launcher().healthy()
    }
    expect(readdirSync(folder()).filter((name) => name.startsWith('0')).sort()).toEqual(['0.5.2', '0.5.3'])
  })
  it('starts the installed version when its memory is damaged', async () => {
    await install('0.5.1')
    put(join(folder(), 'state.json'), '{"use":"../../evil","starts":"x"')
    expect(launcher().begin()).toBeNull()
  })
})
