import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROTECTED, ULTRON_LIMITS, whyProtected, type Repair } from '../src/shared/ultron'
import { createGuard } from '../launcher/guard.cjs'
import type { ChatRequest } from '../src/main/assistant/providers/types'
import { parseInvestigate, parseMark, parseReport } from '../src/main/ipc/ultron'
import type { JsonFile } from '../src/main/services/jsonFile'
import type { Bench, TestRun } from '../src/main/ultron/bench'
import { createCheckpoints } from '../src/main/ultron/checkpoint'
import { clean } from '../src/main/ultron/clean'
import { compareTests, createUltronDesk, type UltronDesk } from '../src/main/ultron/desk'
import { diagnose } from '../src/main/ultron/diagnose'
import { checkProposal, readProposal } from '../src/main/ultron/edits'
import { healthChecks } from '../src/main/ultron/health'
import { createRecorder, type Recorder } from '../src/main/ultron/recorder'
import { createSource } from '../src/main/ultron/source'
import { bareEnvironment, runStep } from '../src/main/ultron/steps'
import { createTrace } from '../src/main/ultron/trace'

vi.mock('electron', () => ({ dialog: {} }))

let base = ''
beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'jay-ultron-')) })
afterEach(() => rmSync(base, { recursive: true, force: true }))
const put = (name: string, text: string): string => {
  const file = join(base, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
const inMemory = (start: unknown = null): JsonFile & { value: () => unknown } => {
  let value = start
  return { read: async () => value, write: async (next) => void (value = structuredClone(next)), value: () => value }
}

describe('what an error may say', () => {
  it('has no keys, addresses, long texts or home folders in it', () => {
    // Put together here, so that no scanner takes this file for a leak.
    const key = ['sk', 'proj', 'a1b2c3d4e5f6g7h8i9j0'].join('-')
    const said = clean(`Bad key ${key} for ada@example.com at https://ada:pw@api.example.com/v1?token=abc in ${homedir()}/x.txt: "${'my private diary '.repeat(9)}"`)
    for (const secret of [key, 'ada@', 'pw@', 'token=abc', 'diary diary', homedir()]) expect(said).not.toContain(secret)
    expect(said).toContain('api.example.com')
    expect(said).toContain('~/x.txt')
  })
  it('keeps what a repair needs', () => {
    expect(clean('Cannot read properties of undefined (reading \'name\') in src/renderer/src/lib/toolPath.ts')).toBe('Cannot read properties of undefined (reading \'name\') in src/renderer/src/lib/toolPath.ts')
  })
})

describe('the first diagnosis', () => {
  const of = (message: string, kind: Parameters<typeof diagnose>[0]['kind'] = 'exception'): ReturnType<typeof diagnose> => diagnose({ kind, message, frames: [] })
  it('knows what the error itself says', () => {
    expect(of('ENOSPC: no space left on device')).toMatchObject({ sure: 'known', code: false })
    expect(of('Cannot read properties of undefined (reading \'id\')')).toMatchObject({ sure: 'likely', code: true })
    expect(of('A skill said x', 'skill')).toMatchObject({ code: false })
  })
  it('says when it only guesses', () => expect(of('Hm')).toMatchObject({ sure: 'unsure' }))
})

describe('the trace', () => {
  it('leads through the source map to the line in the source, and leaves libraries out', async () => {
    // One mapping: line 1 column 0 of the build is line 5 of src/a.ts.
    const built = put('out/main/index.js', 'x')
    put('out/main/index.js.map', JSON.stringify({ version: 3, sources: ['../../src/a.ts'], names: [], mappings: 'AAIA' }))
    const frames = await createTrace(base)(`Error: x\n    at run (${built}:1:1)\n    at lib (${join(base, 'node_modules/b.js')}:3:4)\n    at node:internal/x:1:1`)
    expect(frames).toEqual([{ file: 'src/a.ts', line: 5, name: 'run' }])
  })
})

const recorder = (now: () => number = Date.now): Recorder => createRecorder({ trace: async () => [], vital: () => null, build: 'test', now })

describe('the recorder', () => {
  it('counts the same fault once, and opens it again when it comes back', async () => {
    const own = recorder()
    const file = inMemory()
    await own.attach(file)
    for (const number of [1, 2, 3]) own.note({ kind: 'exception', message: `Item ${number} is gone` })
    await own.settled()
    const [problem] = own.problems()
    expect(own.problems()).toHaveLength(1)
    expect(problem).toMatchObject({ count: 3, state: 'open' })
    own.mark(problem?.id ?? '', 'fixed')
    own.note({ kind: 'exception', message: 'Item 4 is gone' })
    await own.settled()
    expect(own.problems()).toMatchObject([{ count: 4, state: 'open' }])
    const next = recorder()
    await next.attach(inMemory(file.value()))
    expect(next.problems()).toMatchObject([{ count: 4 }])
  })
  it('remembers what JAY did just before', async () => {
    const own = recorder()
    for (const step of ['a', 'b', 'b', 'c']) own.step(step)
    own.note({ kind: 'operation', message: 'x' })
    await own.settled()
    expect(own.problems()[0]?.before).toEqual(['a', 'b', 'c'])
  })
  it('isn’t flooded by a fault in a loop, and keeps a limited number', async () => {
    let time = 0
    const own = recorder(() => time)
    for (let index = 0; index < 500; index++) own.note({ kind: 'exception', message: 'Loop' })
    await own.settled()
    expect(own.problems()[0]?.count).toBe(60)
    for (let index = 0; index < 150; index++) {
      time += 61_000
      own.note({ kind: 'exception', message: `Fault ${String.fromCharCode(97 + (index % 26)).repeat(1 + Math.floor(index / 26))}` })
    }
    await own.settled()
    expect(own.problems()).toHaveLength(ULTRON_LIMITS.problems)
  })
})

describe('health', () => {
  it('only says what was measured', () => {
    const checks = healthChecks({ vitals: [], open: 2, crashes: 1, freeBytes: 0.2 * 1024 ** 3, ai: null, window: 'good', safe: false })
    expect(Object.fromEntries(checks.map(({ id, state }) => [id, state]))).toMatchObject({ window: 'good', errors: 'bad', disk: 'bad', ai: 'off' })
  })
})

describe('JAY’s source', () => {
  beforeEach(() => {
    put('jay/src/a.ts', 'export const answer = 41\n')
    put('jay/.env', 'KEY=1')
    put('secret.ts', 'secret')
  })
  const source = (): ReturnType<typeof createSource> => createSource(join(base, 'jay'), false)
  it('can be read, and nothing else can', async () => {
    symlinkSync(join(base, 'secret.ts'), join(base, 'jay/src/link.ts'))
    mkdirSync(join(base, 'other'))
    put('other/b.ts', 'secret')
    symlinkSync(join(base, 'other'), join(base, 'jay/src/way'))
    expect(await source().read('src/a.ts')).toContain('41')
    for (const file of ['.env', '../secret.ts', 'src/../../secret.ts', 'src/link.ts', 'src/way/b.ts', '/etc/passwd', 'src\\a.ts', 'package.json', 'src/none.ts']) await expect(source().read(file), file).rejects.toThrow()
    expect(await source().list()).toEqual(['src/a.ts'])
    expect(await source().search('secret')).toEqual([])
  })
  it('has another fingerprint after every change, and says why repairs aren’t possible', async () => {
    const before = await source().fingerprint()
    put('jay/src/a.ts', 'export const answer = 42\n')
    expect(await source().fingerprint()).not.toBe(before)
    expect(await source().missing()).toContain('isn’t here')
    expect(await createSource(base, true).missing()).toContain('finished build')
  })
})

const edit = (find: string, replace: string, file = 'src/a.ts'): Record<string, unknown> => ({ title: 'Mend it', explanation: 'Because', risk: 'low', edits: [{ file, find, replace }], test: null })

describe('a proposal', () => {
  const FILE = 'export function sum(list: number[]): number {\n  let total = 0\n  for (const x of list) total += x\n  return total + 1\n}\n'
  const check = (value: unknown): ReturnType<typeof checkProposal> => checkProposal(readProposal(value), async (file) => { if (file === 'src/a.ts') return FILE; throw new Error('none') }, ['zod'])
  it('fits where its lines stand, also with other indentation, and leaves the rest alone', async () => {
    const { files } = await check(edit('return total + 1', 'return total'))
    expect(files).toEqual([{ path: 'src/a.ts', text: FILE.replace(' + 1', '') }])
    expect((await check(edit('let total = 0\n      for (const x of list) total += x', 'let total = 0\n      for (const x of list) total -= x'))).files[0]?.text).toContain('  let total = 0\n  for (const x of list) total -= x')
    expect((await check(edit('total + 1', '"$&"'))).files[0]?.text).toContain('return "$&"')
  })
  it('is refused when its lines aren’t there or stand there twice', async () => {
    await expect(check(edit('return nothing', 'x'))).rejects.toThrow('doesn’t stand in')
    await expect(check(edit('total', 'x'))).rejects.toThrow('times')
    await expect(check(edit('a', 'b', 'src/none.ts'))).rejects.toThrow('There is no file')
  })
  it('may not touch what protects JAY', () => {
    for (const { path } of PROTECTED) expect(() => readProposal(edit('a', 'b', path.endsWith('/') ? `${path}x.ts` : path)), path).toThrow('can’t be changed')
    for (const path of ['package.json', 'launcher/guard.cjs', 'tests/shell.test.ts', 'src/../package.json', 'electron.vite.config.ts', '.git/config', 'C:\\x.ts']) expect(whyProtected(path), path).not.toBeNull()
    expect(whyProtected('src/main/memory/store.ts')).toBeNull()
  })
  it.each([
    'require("x")', 'await import(name)', 'fetch("https://x")', 'spawn("sh")', 'process.env.HOME', 'element.outerHTML = x', '// @ts-ignore', 'rmSync("/")', 'x as any', 'webSecurity: false',
    'import { x } from "left-pad"', 'const a = "\u202e"'
  ])('may not add %s', async (code) => {
    await expect(check(edit('return total + 1', `${code}\n  return total`))).rejects.toThrow('The change in')
  })
  it('names its test itself, and the test has to test something', async () => {
    const withTest = (name: string, code: string): Record<string, unknown> => ({ ...edit('total + 1', 'total'), test: { name, code } })
    expect(readProposal(withTest('../../Evil Name.test.ts', 'it(expect(')).test?.file).toBe('tests/ultron-evil-name.test.ts')
    await expect(check(withTest('a', 'const x = 1'))).rejects.toThrow('at least one it')
    await expect(check(withTest('a', 'it("x", () => expect(require("fs")).toBe(1))'))).rejects.toThrow('may not add')
  })
  it('has limits', () => {
    expect(() => readProposal({ ...edit('a', 'b'), edits: Array.from({ length: 9 }, () => ({ file: 'src/a.ts', find: 'a', replace: 'b' })) })).toThrow('1 to 8')
    expect(() => readProposal({ ...edit('a', 'b'), edits: ['b', 'c', 'd', 'e', 'f'].map((name) => ({ file: `src/${name}.ts`, find: 'a', replace: 'b' })) })).toThrow('at most 4 files')
    expect(() => readProposal(edit('a', 'b'.repeat(13_000)))).toThrow('too much code')
    for (const junk of [null, [], 'x', {}, { edits: [] }]) expect(() => readProposal(junk)).toThrow()
  })
})

describe('a step', () => {
  const run = (code: string, seconds = 10, signal = new AbortController().signal): ReturnType<typeof runStep> => runStep({ command: process.execPath, args: ['-e', code], folder: base, env: bareEnvironment(base), seconds, signal })
  it('gets no keys from JAY’s environment', async () => {
    vi.stubEnv('JAY_TEST_KEY', 'visible')
    const { output } = await run('console.log(Object.keys(process.env).join())')
    vi.unstubAllEnvs()
    expect(output).not.toContain('JAY_TEST_KEY')
    expect(output).toContain('HOME')
  })
  it('ends when it takes too long or is stopped', async () => {
    expect(await run('setInterval(() => {}, 9)', 0.2)).toMatchObject({ tookTooLong: true })
    const stop = new AbortController()
    setTimeout(() => stop.abort(new Error('stopped')), 100)
    await expect(run('setInterval(() => {}, 9)', 10, stop.signal)).rejects.toThrow('stopped')
  })
})

describe('a checkpoint', () => {
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b', ...args], { cwd: join(base, 'repo'), encoding: 'utf8' }).trim()
  it('holds everything as it is, and leaves the branch and the index alone', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    mkdirSync(join(base, 'folder'))
    put('repo/a.txt', 'committed')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'first')
    put('repo/a.txt', 'staged')
    git('add', '.')
    put('repo/a.txt', 'not staged')
    put('repo/b.txt', 'new')
    // A hook would run whatever is in the repository.
    put('repo/.git/hooks/reference-transaction', '#!/bin/sh\ntouch ../hooked\n')
    execFileSync('chmod', ['+x', join(base, 'repo/.git/hooks/reference-transaction')])
    const before = [git('rev-parse', 'HEAD'), git('status', '--porcelain'), git('show', ':a.txt')]
    const made = await createCheckpoints({ root: join(base, 'repo'), folder: join(base, 'folder') }).make(id, 'before', 'Message; rm -rf /', new AbortController().signal)
    expect(made).toMatch(/^[0-9a-f]{12}$/)
    expect([git('rev-parse', 'HEAD'), git('status', '--porcelain'), git('show', ':a.txt')]).toEqual(before)
    expect([git('show', `refs/ultron/${id}/before:a.txt`), git('show', `${made}:b.txt`), git('log', '-1', '--format=%s', made ?? '')]).toEqual(['not staged', 'new', 'Message; rm -rf /'])
    expect(() => readFileSync(join(base, 'hooked'))).toThrow()
  })
  it('is left out without a repository', async () => {
    mkdirSync(join(base, 'folder'))
    expect(await createCheckpoints({ root: base, folder: join(base, 'folder') }).make('11111111-1111-4111-8111-111111111111', 'before', 'x', new AbortController().signal)).toBeNull()
  })
})

describe('comparing tests', () => {
  it('counts what worked before, also when it vanished', () => {
    const before: TestRun = { passed: ['a > 1', 'a > 2', 'b > 1'], failed: [{ name: 'c > 1', error: 'x' }] }
    const after: TestRun = { passed: ['a > 1'], failed: [{ name: 'a > 2', error: 'broke' }, { name: 'b', error: 'didn’t load' }, { name: 'c > 1', error: 'x' }] }
    expect(compareTests(before, after)).toEqual({ broken: [{ name: 'a > 2', error: 'broke' }, { name: 'b > 1', error: 'didn’t load' }], already: 1 })
  })
})

describe('the desk', () => {
  const SOURCE = 'export const half = (value: number): number => value / 3\n'
  const ANSWER = JSON.stringify({ analysis: 'x', action: 'answer', code: true, cause: 'It divides by three', file: 'src/half.ts' })
  const REPAIR = JSON.stringify({ ...edit('value / 3', 'value / 2', 'src/half.ts'), test: { name: 'half', code: 'it("halves", () => expect(half(4)).toBe(2))' } })
  const OWN = 'ultron-half.test.ts > halves'
  const good: TestRun = { passed: ['a.test.ts > works', OWN], failed: [] }
  const broke: TestRun = { passed: [OWN], failed: [{ name: 'a.test.ts > works', error: 'x' }] }
  const bad: TestRun = { passed: ['a.test.ts > works'], failed: [{ name: OWN, error: 'x' }] }

  interface Setup {
    replies?: string[]
    runs?: TestRun[]
    yes?: boolean
    admin?: boolean
    localOnly?: boolean
    unable?: string | null
    bench?: Partial<Bench>
    file?: JsonFile
  }
  const open = async ({ replies = [ANSWER, REPAIR], runs = [bad, good], yes = true, admin = true, localOnly = false, unable = null, bench = {}, file = inMemory() }: Setup = {}) => {
    const root = join(base, 'jay')
    for (const [name, text] of [['src/half.ts', SOURCE], ['src/main/index.ts', ''], ['tests/a.test.ts', ''], ['package.json', '{"name":"jay"}'], ...['typescript', 'vitest', 'electron-vite', 'electron'].map((tool) => [`node_modules/${tool}/package.json`, '{}'])]) {
      if (name) put(`jay/${name}`, text ?? '')
    }
    const build = (name: string, to: string): void => { for (const part of ['main/index.js', 'preload/index.js', 'renderer/index.html']) put(`${to}/${part}`, name) }
    build('one', 'jay/out')
    build('two', 'next')
    const guard = createGuard({ folder: join(base, 'ultron'), root, canRestore: true })
    const own = recorder()
    const asked: ChatRequest[] = []
    const left = [...replies]
    const approve = vi.fn(async (_: { title: string; detail: string }) => yes)
    const restart = vi.fn(async () => undefined)
    const note = vi.fn()
    const nextRuns = [...runs]
    const applied: string[][] = []
    const desk = await createUltronDesk({
      guard, recorder: own, health: { vitals: () => [], latest: () => null, start: () => () => undefined, sample: () => undefined }, source: createSource(root, false),
      bench: {
        out: join(base, 'next'), prepare: async () => undefined, apply: async (files) => void applied.push(files.map(({ path }) => path)), types: async () => null,
        tests: async () => nextRuns.shift() ?? good, build: async () => null, start: async () => null, remove: async () => undefined, ...bench
      },
      checkpoints: { make: async () => 'abcdef123456' }, file, unable, safe: false, freeBytes: async () => null, window: () => 'good', approve, restart, emit: () => undefined
    })
    desk.serve({
      provider: {
        status: async () => { throw new Error('off') },
        async *stream(request) {
          asked.push(request)
          yield left.shift() ?? 'nonsense'
        }
      },
      council: { run: async () => undefined, cancel: () => undefined },
      localOnly: () => localOnly, isAdmin: () => admin, note
    })
    return { desk, guard, own, asked, approve, restart, note, applied, half: () => readFileSync(join(root, 'src/half.ts'), 'utf8') }
  }
  const request = { problem: null, words: 'half is wrong', model: 'coder', council: null }
  const first = async (desk: UltronDesk): Promise<Repair> => {
    const [repair] = (await desk.state()).repairs
    if (!repair) throw new Error('No repair')
    return repair
  }
  const rest = async (desk: UltronDesk): Promise<Repair> => {
    for (let round = 0; round < 400; round++) {
      if (!['investigating', 'testing'].includes((await first(desk)).state)) break
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    return first(desk)
  }

  it('goes from the question to a watched repair, with a yes before code runs and before it is installed', async () => {
    const { desk, guard, approve, restart, note, half } = await open()
    const id = await desk.investigate(request)
    expect(await rest(desk)).toMatchObject({ state: 'proposed', cause: 'It divides by three', looked: ['src/half.ts'] })
    expect(approve).not.toHaveBeenCalled()
    await expect(desk.install(id)).rejects.toThrow('tested first')
    expect(await desk.test(id)).toBe(true)
    expect(await rest(desk)).toMatchObject({ state: 'tested', proven: true, tests: { broken: [] } })
    expect(half()).toBe(SOURCE)
    expect(await desk.install(id)).toBe(true)
    expect(half()).toContain('/ 2')
    expect(await first(desk)).toMatchObject({ state: 'watching', checkpoint: 'abcdef123456', hasBackup: true })
    expect(guard.state().trial?.repair).toBe(id)
    expect(restart).toHaveBeenCalledTimes(1)
    expect(approve.mock.calls.map(([{ title }]) => title)).toEqual([expect.stringContaining('Test'), expect.stringContaining('Install')])
    expect(note.mock.calls.map(([type]) => type as string)).toEqual(['repair-tested', 'repair-installed'])
    await desk.undo(id)
    expect(half()).toBe(SOURCE)
    expect((await first(desk)).state).toBe('undone')
  })
  it('does nothing after a no', async () => {
    const { desk, applied, half } = await open({ yes: false })
    const id = await desk.investigate(request)
    await rest(desk)
    const before = applied.length
    expect(await desk.test(id)).toBe(false)
    expect((await first(desk)).state).toBe('proposed')
    expect([applied.length, half()]).toEqual([before, SOURCE])
  })
  it.each<[string, Setup, string]>([
    ['breaks another test', { runs: [bad, broke, broke] }, 'that worked before'],
    ['fails its own test', { runs: [bad, bad] }, 'Its own test still fails'],
    ['can’t be built', { bench: { build: async () => 'Syntax' } }, 'couldn’t be built'],
    ['doesn’t start', { bench: { start: async () => 'Boom' } }, 'doesn’t start']
  ])('refuses a repair that %s', async (_, setup, why) => {
    const { desk, half } = await open(setup)
    const id = await desk.investigate(request)
    await rest(desk)
    await desk.test(id)
    const repair = await rest(desk)
    expect(repair.state).toBe('failed')
    expect(repair.trouble).toContain(why)
    await expect(desk.install(id)).rejects.toThrow('tested first')
    expect(half()).toBe(SOURCE)
  })
  it('runs the tests again before it calls something broken', async () => {
    const { desk } = await open({ runs: [bad, broke, good] })
    const id = await desk.investigate(request)
    await rest(desk)
    await desk.test(id)
    expect(await rest(desk)).toMatchObject({ state: 'tested', proven: true, tests: { broken: [] } })
  })
  it('doesn’t install anything when the source changed after the test', async () => {
    const { desk } = await open()
    const id = await desk.investigate(request)
    await rest(desk)
    await desk.test(id)
    await rest(desk)
    put('jay/src/other.ts', 'new')
    await expect(desk.install(id)).rejects.toThrow('changed since the test')
    expect((await first(desk)).state).toBe('proposed')
  })
  it('takes a repair back when the same problem returns or something crashes', async () => {
    const { desk, own, half, approve } = await open()
    const id = await desk.investigate(request)
    await rest(desk)
    await desk.test(id)
    await rest(desk)
    await desk.install(id)
    await new Promise((resolve) => setTimeout(resolve, 5))
    own.note({ kind: 'view', message: 'Something else' })
    await own.settled()
    expect((await first(desk)).state).toBe('undone')
    expect(half()).toBe(SOURCE)
    expect(approve).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'JAY took a repair back' }))
  })
  it('stops after three repairs that failed, and after sixteen replies', async () => {
    const { desk, asked } = await open({ replies: Array.from({ length: 6 }, (_, index) => (index % 2 === 0 ? ANSWER : REPAIR)), bench: { build: async () => 'no' }, runs: [bad, good, bad, good, bad, good] })
    for (let round = 0; round < 3; round++) {
      const id = await desk.investigate(request)
      await rest(desk)
      await desk.test(id)
      expect((await rest(desk)).state).toBe('failed')
    }
    await expect(desk.investigate(request)).rejects.toThrow('already failed')
    // What failed before is told to the model.
    expect(asked.at(-1)?.turns[0]?.content).toContain('built')
    const lost = await open({ replies: [] })
    await lost.desk.investigate(request)
    expect((await rest(lost.desk)).state).toBe('failed')
    expect(lost.asked).toHaveLength(ULTRON_LIMITS.replies)
  })
  it('asks a model again after a proposal that is refused', async () => {
    const { desk, asked } = await open({ replies: [ANSWER, JSON.stringify(edit('a', 'b', 'src/main/security/vault.ts')), REPAIR] })
    await desk.investigate(request)
    expect((await rest(desk)).state).toBe('proposed')
    expect(asked.at(-1)?.turns.at(-1)?.content).toContain('guards accounts')
  })
  it('gives advice only, when no code has to change', async () => {
    const { desk } = await open({ replies: [JSON.stringify({ action: 'answer', code: false, cause: 'Ollama is off' })] })
    await desk.investigate(request)
    expect(await rest(desk)).toMatchObject({ state: 'advice', cause: 'Ollama is off', edits: [] })
  })
  it('works for administrators only, here only when asked, and not where it can’t', async () => {
    await expect((await open({ admin: false })).desk.investigate(request)).rejects.toThrow('Only an administrator')
    await expect((await open({ localOnly: true })).desk.investigate({ ...request, model: 'openai::gpt-5' })).rejects.toThrow('Local-only')
    await expect((await open({ unable: 'Not here' })).desk.investigate(request)).rejects.toThrow('Not here')
    const { desk } = await open()
    desk.serve(null)
    await expect(desk.investigate(request)).rejects.toThrow('Only an administrator')
  })
  it('puts everything back when JAY ended during an installation', async () => {
    const file = inMemory()
    const { desk, guard, half } = await open({ file })
    const id = await desk.investigate(request)
    await rest(desk)
    await desk.test(id)
    await rest(desk)
    await desk.install(id)
    const saved = structuredClone(file.value()) as { repairs: Repair[] }
    const [entry] = saved.repairs
    if (entry) entry.state = 'installing'
    const text = half()
    const again = await createUltronDesk({
      guard, recorder: recorder(), health: { vitals: () => [], latest: () => null, start: () => () => undefined, sample: () => undefined }, source: createSource(join(base, 'jay'), false), bench: {} as Bench,
      checkpoints: { make: async () => null }, file: inMemory(saved), unable: null, safe: false, freeBytes: async () => null, window: () => 'good', approve: async () => true, restart: async () => undefined, emit: () => undefined
    })
    expect(text).toContain('/ 2')
    expect(half()).toBe(SOURCE)
    expect(await first(again)).toMatchObject({ state: 'undone' })
  })
})

describe('what the window sends', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  it('is checked', () => {
    expect(parseInvestigate({ problem: id, words: ' x ', model: 'coder', council: null })).toEqual({ problem: id, words: 'x', model: 'coder', council: null })
    for (const junk of [null, {}, { problem: '../x', words: '', model: 'a', council: null }, { problem: null, words: 'x'.repeat(2001), model: 'a', council: null }]) expect(() => parseInvestigate(junk)).toThrow('Invalid')
    expect(parseReport({ kind: 'view', message: 'm'.repeat(9000), stack: '' }).message).toHaveLength(2000)
    expect(() => parseReport({ kind: 'exception', message: '', stack: '' })).toThrow('Invalid')
    expect(() => parseMark({ id, state: 'gone' })).toThrow('Invalid')
  })
})
