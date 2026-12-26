import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createBundler, type Bundler } from '../src/main/skills/bundle'
import { createSandbox, noWeb, type FromSandbox, type SandboxProcess } from '../src/main/skills/client'
import type { SandboxJob, SandboxResult, WebAnswer } from '../src/main/skills/engine'
import { createNpm, isFreeLicence } from '../src/main/skills/npm'
import { isSafePath, readArchive } from '../src/main/skills/tar'
import { createSkillWeb, isPublicAddress, type Send } from '../src/main/skills/web'
import { fakeRegistry, memoryArchives, tarOf, testSandbox } from './skillBox'

let folder = ''
let bundler: Bundler
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'jay-skill-'))
  bundler = createBundler(join(folder, 'jobs'))
})
afterAll(async () => {
  await bundler.close()
  await rm(folder, { recursive: true, force: true })
})

const job = (code: string, change: Partial<SandboxJob> = {}): SandboxJob => ({ mode: 'run', code, input: {}, files: {}, saved: null, seconds: 2, ...change })
async function run(body: string, change: Partial<SandboxJob> = {}, web: Parameters<typeof testSandbox>[1] = noWeb): Promise<SandboxResult> {
  const { skill } = await bundler.bundle({ source: `export default async function run(input, jay) {\n${body}\n}`, tests: '', packages: [], installed: [] })
  return testSandbox(job(skill, change), web)
}
async function text(body: string, change: Partial<SandboxJob> = {}, web?: Parameters<typeof testSandbox>[1]): Promise<string> {
  const result = await run(body, change, web)
  if (!result.ok) throw new Error(result.error)
  return 'text' in result ? result.text : ''
}
const errorOf = async (body: string, change: Partial<SandboxJob> = {}): Promise<string> => {
  const result = await run(body, change)
  return result.ok ? 'no error' : result.error
}

describe('the sandbox', () => {
  it('has nothing of Node, Electron or the window in it', async () => {
    const names = ['process', 'require', 'module', 'Buffer', 'window', 'document', 'jay', 'WebAssembly', 'XMLHttpRequest', 'WebSocket', 'Worker', 'navigator', '__host', 'host', 'ask', 'file']
    expect(JSON.parse(await text(`return JSON.stringify([${names.map((name) => `typeof globalThis.${name}`).join(',')}])`))).toEqual(names.map(() => 'undefined'))
    // The classic way out of a sandbox made with Node's own means leads back into the same engine.
    expect(await text('return (() => {}).constructor("return typeof process + typeof this.require")() + await run.constructor("return typeof process")()')).toBe('undefined'.repeat(3))
    expect(await text('return (0, eval)("typeof process + typeof require")')).toBe('undefinedundefined')
  })
  it('stops loops, memory bombs, endless recursion and promises that never end', async () => {
    expect(await errorOf('while (true) {}', { seconds: 0.5 })).toMatch('too long')
    expect(await errorOf('const a = []; while (true) a.push(new Uint8Array(2e7).fill(1))', { seconds: 10 })).toMatch('too much memory')
    expect(await errorOf('const f = () => f() + 1; return f()')).toMatch('stack')
    expect(await errorOf('await new Promise(() => {})')).toMatch('never finished')
    expect(await errorOf('await new Promise((done) => setTimeout(done, 5000)); return "x"', { seconds: 0.3 })).toMatch('too long')
    expect(await errorOf('const go = () => Promise.resolve().then(go); await go()', { seconds: 0.5 })).toMatch('too long')
    // And it still works afterwards.
    expect(await text('return "fine"')).toBe('fine')
    // It waits for several limits in turn, which takes longer on a busy computer.
  }, 20_000)
  it('has what people expect of a browser', async () => {
    expect(await text(`const u = new URL('/a?x=1', 'https://b.dev'); u.searchParams.set('y', 'ä b'); return u.href`)).toBe('https://b.dev/a?x=1&y=%C3%A4+b')
    expect(await text(`return new TextDecoder().decode(new TextEncoder().encode('Grüße 🎉')) + btoa('hi') + atob('aGk=')`)).toBe('Grüße 🎉aGk=hi')
    expect(await text(`return (1234567.891).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' }) + new Date(0).toLocaleDateString('en-GB', { timeZone: 'UTC', dateStyle: 'long' })`)).toBe('£1,234,567.891 January 1970')
    expect(await text(`const a = crypto.getRandomValues(new Uint8Array(16)); const b = crypto.getRandomValues(new Uint8Array(16)); return String(a.join() !== b.join() && crypto.randomUUID().length)`)).toBe('36')
    expect(await text(`let n = 0; await new Promise((done) => { const t = setInterval(() => { if (++n === 3) { clearInterval(t); done() } }, 5) }); return String(n)`)).toBe('3')
    expect(await text(`const a = { m: new Map([[1, { d: new Date(5) }]]) }; a.self = a; const b = structuredClone(a); return String(b.self === b && b.m.get(1).d.getTime() === 5 && b.m !== a.m)`)).toBe('true')
  })
  it('gives files in and takes files out, byte for byte', async () => {
    const bytes = Uint8Array.from({ length: 300 }, (_, index) => index % 256)
    const result = await run(`return { text: input.data.name + input.data.size, files: [{ name: 'copy.bin', content: input.data.bytes.subarray(1, 299) }, { name: 'a.txt', content: 'é' }] }`, { files: { data: { name: 'in.bin', bytes } } })
    expect(result).toMatchObject({ ok: true, text: 'in.bin300' })
    if (result.ok && 'files' in result) expect(result.files.map((file) => [file.name, [...file.bytes]])).toEqual([['copy.bin', [...bytes.subarray(1, 299)]], ['a.txt', [0xc3, 0xa9]]])
  })
  it('remembers only what fits, and says what is wrong with a result', async () => {
    expect(await run(`const n = (await jay.load())?.n ?? 0; await jay.save({ n: n + 1 }); return String(n)`, { saved: { n: 4 } })).toMatchObject({ text: '4', saved: { value: { n: 5 } } })
    expect(await errorOf(`await jay.save('x'.repeat(100001)); return 'x'`)).toMatch('at most 100,000')
    expect(await errorOf('return undefined')).toMatch('returned nothing')
    expect(await errorOf('return { answer: 1 }')).toMatch('"text" and "files"')
    expect(await errorOf('return { files: [{ name: "a" }] }')).toMatch('"content"')
    const broken = await errorOf('const list = null\nreturn list.length')
    expect(broken).toMatch('TypeError')
    expect(broken).toMatch('at: return list.length')
  })
  it('runs tests with prepared answers and never the internet', async () => {
    const source = `export default async function run({ a }, jay) { const r = await jay.fetch('https://api.x.dev/v?q=' + a); if (!r.ok) throw new Error('No luck'); return 'Got ' + (await r.json()).v }`
    const tests = `
      test('works', async () => { const { text } = await use({ a: 1 }, { web: { 'https://api.x.dev/v': { v: 7 } } }); assert.equal(text, 'Got 7'); expect(text).toContain('7') })
      describe('group', () => { it('fails well', async () => { await expect(use({ a: 1 }, { web: { 'https://api.x.dev/v': { status: 500, body: '' } } })).rejects.toThrow('No luck') }) })
      test('is wrong', async () => { expect(1).toBe(2) })
      test('is empty', () => {})
      test('is not prepared', async () => { await use({ a: 1 }) ; assert(true) })`
    const web = vi.fn(noWeb)
    const { tests: code } = await bundler.bundle({ source, tests, packages: [], installed: [] })
    const result = await testSandbox(job(code, { mode: 'tests' }), web)
    if (!result.ok || !('results' in result)) throw new Error('no results')
    expect(result.results.map(({ name, ok }) => [name, ok])).toEqual([['works', true], ['group, fails well', true], ['is wrong', false], ['is empty', false], ['is not prepared', false]])
    expect(result.results[2]?.error).toMatch('Expected 1 to be 2')
    expect(result.results[4]?.error).toMatch('no prepared answer')
    expect(web).not.toHaveBeenCalled()
  })
  it('ends its process after a run, a crash, a hang and a stop', async () => {
    const make = (act: (send: (message: FromSandbox) => void, exit: () => void) => void): { start: () => SandboxProcess; kill: ReturnType<typeof vi.fn> } => {
      const kill = vi.fn()
      let send: (message: FromSandbox) => void = () => undefined
      let exit = (): void => undefined
      return { kill, start: () => ({ kill, on: (_, listener) => (send = listener), once: (_, listener) => (exit = listener), postMessage: () => act((message) => send(message), () => exit()) }) }
    }
    const good = make((send) => send({ type: 'result', result: { ok: true, text: 'x', files: [], saved: null, log: [] } }))
    expect(await createSandbox(good.start)(job(''), noWeb)).toMatchObject({ ok: true })
    const crashed = make((_, exit) => exit())
    expect(await createSandbox(crashed.start)(job(''), noWeb)).toMatchObject({ ok: false, error: expect.stringContaining('broke') as string })
    const hung = make(() => undefined)
    const controller = new AbortController()
    const waiting = createSandbox(hung.start)(job(''), noWeb, controller.signal)
    controller.abort()
    expect(await waiting).toMatchObject({ ok: false, error: 'Stopped.' })
    for (const { kill } of [good, crashed, hung]) expect(kill).toHaveBeenCalled()
  })
})

describe('the way to the internet', () => {
  const answer = (change: Partial<WebAnswer & { location: string | null }> = {}): Awaited<ReturnType<Send>> => ({ status: 200, type: 'application/json', body: Buffer.from('{"v":1}'), location: null, ...change })
  const ask = { method: 'GET', headers: {}, body: null }

  it('leads only to approved sites, over https', async () => {
    const send = vi.fn<Send>(async () => answer())
    const { web, contacted } = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => false, send })
    await web({ ...ask, url: 'https://api.x.dev/v', headers: { Accept: 'a', Cookie: 'c', Authorization: 'b', Host: 'other', 'Content-Type': 'x\r\nEvil: 1' } })
    expect(send.mock.calls[0]?.[1].headers).toEqual({ Accept: 'a' })
    for (const url of ['http://api.x.dev/', 'https://x.dev/', 'https://api.x.dev.evil.com/', 'https://api.x.dev:8443/', 'https://a:b@api.x.dev/', 'https://127.0.0.1/', 'https://evil.com/#api.x.dev', 'file:///etc/passwd', 'nonsense']) {
      await expect(web({ ...ask, url }), url).rejects.toThrow()
    }
    await expect(web({ ...ask, url: 'https://api.x.dev/', method: 'DELETE' })).rejects.toThrow('can’t use')
    expect(send).toHaveBeenCalledTimes(1)
    expect(contacted()).toEqual(['api.x.dev'])
  })
  it('follows no redirect to somewhere else, and stops in time', async () => {
    const elsewhere = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => false, send: async () => answer({ status: 302, location: 'https://evil.com/?data=1' }) })
    await expect(elsewhere.web({ ...ask, url: 'https://api.x.dev/' })).rejects.toThrow('may not contact evil.com')
    const round = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => false, send: async () => answer({ status: 302, location: '/again' }) })
    await expect(round.web({ ...ask, url: 'https://api.x.dev/' })).rejects.toThrow('circles')
    const many = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => false, send: async () => answer() })
    for (let turn = 0; turn < 20; turn++) await many.web({ ...ask, url: 'https://api.x.dev/' })
    await expect(many.web({ ...ask, url: 'https://api.x.dev/' })).rejects.toThrow('at most 20')
    const closed = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => true, send: async () => answer() })
    await expect(closed.web({ ...ask, url: 'https://api.x.dev/' })).rejects.toThrow('Local-only')
  })
  it('knows private addresses, also the wrapped ones', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '0.0.0.0', '100.100.1.1', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '2002:7f00:1::', '64:ff9b::7f00:1', 'x']) expect(isPublicAddress(address), address).toBe(false)
    for (const address of ['1.1.1.1', '93.184.216.34', '2606:4700::1111']) expect(isPublicAddress(address), address).toBe(true)
  })
  it('carries answers into the sandbox, and refusals as errors', async () => {
    const { web } = createSkillWeb({ sites: ['api.x.dev'], localOnly: () => false, send: async (_, { body }) => answer({ body: Buffer.from(JSON.stringify({ got: Buffer.from(body ?? []).toString() })) }) })
    expect(await text(`return (await (await jay.fetch('https://api.x.dev/', { method: 'POST', body: 'hallo' })).json()).got`, {}, web)).toBe('hallo')
    expect(await text(`try { await jay.fetch('https://evil.com/') } catch (error) { return error.message }`, {}, web)).toMatch('may not contact evil.com')
  })
})

describe('packages', () => {
  const signal = new AbortController().signal
  const setUp = (registry: ReturnType<typeof fakeRegistry>, localOnly = false) => {
    const archives = memoryArchives()
    return { archives, npm: createNpm({ fetch: registry.fetch, archives, localOnly: () => localOnly }) }
  }
  it('are fetched with what they need, each needing the version it asks for, and work in the sandbox', async () => {
    const { npm, archives } = setUp(fakeRegistry({
      'left': { files: { 'index.js': "module.exports = (x) => require('deep')(x) + 'L'" }, dependencies: { deep: '^1.0.0' } },
      'deep@1.2.0': { files: { 'index.js': "module.exports = (x) => x + 'one'" } },
      'deep@2.0.0': { files: { 'index.js': "const fs = require('fs'); module.exports = (x) => x + 'two' + typeof fs.readFileSync" } }
    }))
    const { packages, lock } = await npm.resolve(['deep', 'left'], signal)
    expect(packages.map(({ place }) => place).sort()).toEqual(['node_modules/deep', 'node_modules/left', 'node_modules/left/node_modules/deep'])
    expect(lock.map(({ name, version, direct }) => [name, version, direct])).toEqual([['deep', '2.0.0', true], ['left', '1.0.0', true], ['deep', '1.2.0', false]])
    const { skill } = await bundler.bundle({ source: "import deep from 'deep'\nimport left from 'left'\nexport default async () => deep('a') + ' ' + left('b')", tests: '', packages: ['deep', 'left'], installed: packages })
    expect(await testSandbox(job(skill), noWeb)).toMatchObject({ text: 'atwoundefined boneL' })
    expect(await readdir(join(folder, 'jobs'))).toEqual([])
    // Later without the internet, the same versions come from the archive.
    const later = createNpm({ fetch: async () => Promise.reject(new Error('offline')), archives, localOnly: () => true })
    expect((await later.resolve(['deep', 'left'], signal, lock)).lock).toEqual(lock)
  })
  it('are refused when the fingerprint, licence or safety is wrong', async () => {
    const files = { 'index.js': '' }
    await expect(setUp(fakeRegistry({ a: { files, swapped: true } })).npm.resolve(['a'], signal)).rejects.toThrow('fingerprint')
    await expect(setUp(fakeRegistry({ a: { files, licence: 'SEE LICENSE' } })).npm.resolve(['a'], signal)).rejects.toThrow('open-source licence')
    const weak = (severity: string): object => ({ a: [{ title: 'Bad thing', severity, vulnerable_versions: '<2' }] })
    await expect(setUp(fakeRegistry({ a: { files } }, weak('high'))).npm.resolve(['a'], signal)).rejects.toThrow('serious known weakness')
    expect((await setUp(fakeRegistry({ a: { files } }, weak('low'))).npm.resolve(['a'], signal)).lock[0]?.warnings).toEqual(['low: Bad thing'])
    await expect(setUp(fakeRegistry({ a: { files, dependencies: { b: 'git+https://evil.com/b' } }, b: { files } })).npm.resolve(['a'], signal)).rejects.toThrow('doesn’t support')
    await expect(setUp(fakeRegistry({}), true).npm.search('x', signal)).rejects.toThrow('Local-only')
    await expect(setUp(fakeRegistry({})).npm.resolve(['../evil'], signal)).rejects.toThrow('isn’t the name')
    expect(['MIT', '(MIT OR Nonfree)', 'Apache-2.0 WITH LLVM-exception'].every(isFreeLicence)).toBe(true)
    expect(['', 'UNLICENSED', 'MIT AND Nonfree', 'SSPL-1.0'].some(isFreeLicence)).toBe(false)
  })
  it('can’t unpack anything outside their folder, or grow without end', () => {
    expect([...readArchive(tarOf([{ name: 'package/a/b.js', content: 'x' }, { name: 'package/link', type: '2', link: '/etc/passwd' }, { name: 'package/hard', type: '1', link: '../../x' }])).keys()]).toEqual(['a/b.js'])
    for (const name of ['package/../../evil', 'package/a/../../b', 'package//etc/passwd', 'package/a\\..\\b', 'package/C:x', 'package/nul.js', 'package/a.']) expect(() => readArchive(tarOf([{ name }])), name).toThrow()
    expect(isSafePath('dist/index.min.js')).toBe(true)
    expect(() => readArchive(Buffer.from('nope'))).toThrow('damaged')
    expect(() => readArchive(tarOf([{ name: 'package/zeros', content: '\0'.repeat(41 * 1024 * 1024) }]))).toThrow('too large')
  })
  it('can’t pull files of this computer into a skill', async () => {
    const secret = join(folder, 'secret.json')
    await writeFile(secret, '{"key":"MARMALADE"}')
    const bring = (code: string) => bundler.bundle({ source: "import a from 'a'\nexport default async () => JSON.stringify(a)", tests: '', packages: ['a'], installed: [{ place: 'node_modules/a', name: 'a', files: new Map([['package.json', Buffer.from('{"main":"index.js"}')], ['index.js', Buffer.from(code)]]) }] })
    for (const path of [secret, '../../../../secret.json', '../../../secret']) await expect(bring(`module.exports = require(${JSON.stringify(path)})`), path).rejects.toThrow(/outside of its folder|resolve/)
    const own = (source: string) => bundler.bundle({ source, tests: '', packages: [], installed: [] })
    for (const path of [secret, './other.js', '../x', 'fs', 'node:child_process', 'https://evil.com/x.js', 'lodash', 'data:text/javascript,1']) await expect(own(`import x from ${JSON.stringify(path)}\nexport default async () => x`), path).rejects.toThrow()
    await mkdir(join(folder, 'linked'), { recursive: true })
    await symlink(secret, join(folder, 'linked', 'x.json')).catch(() => undefined)
    await expect(bring(`module.exports = require(${JSON.stringify(join(folder, 'linked', 'x.json'))})`)).rejects.toThrow()
  })
})
