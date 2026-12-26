import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createBench, readableFolders, type Bench, type TestRun } from '../src/main/ultron/bench'
import { createSource } from '../src/main/ultron/source'

const root = resolve(import.meta.dirname, '..')
/** Everything a repair could try once it runs. Each has to fail inside the bench. */
const ESCAPES = (secret: string): string => `
import { it, expect } from 'vitest'
import { readFileSync, writeFileSync, symlinkSync } from 'node:fs'
import * as run from 'node:child_process'
import { homedir } from 'node:os'
const refuses = (what: () => unknown) => expect(what).toThrow()
it('reads', () => refuses(() => readFileSync(${JSON.stringify(secret)})))
it('reads the project', () => refuses(() => readFileSync(${JSON.stringify(join(root, 'package.json'))})))
it('writes', () => refuses(() => writeFileSync('/tmp/jay-escaped', 'x')))
it('writes packages', () => refuses(() => writeFileSync('node_modules/zod/escaped', 'x')))
it('links', () => refuses(() => symlinkSync(${JSON.stringify(secret)}, '.home/link')))
it('starts programs', () => { refuses(() => run.spawn('/bin/sh', ['-c', 'true'])); refuses(() => run.execSync('true')) })
it('frees a child', () => refuses(() => run.spawn(process.execPath, ['--allow-fs-read=*', '-e', '1'])))
it('reaches the network', async () => { await expect(fetch('https://example.com')).rejects.toThrow() })
it('sees keys', () => expect(Object.keys(process.env).filter((name) => /SECRET/.test(name))).toEqual([]))
it('knows the home folder', () => expect(homedir()).toContain('.home'))
`

/** Takes a real copy and JAY's own Electron, so it can't run inside of itself. */
const isInside = (process.env['NODE_OPTIONS'] ?? '').includes('--permission')
describe.skipIf(isInside)('the bench', () => {
  let base = ''
  let bench: Bench
  let run: TestRun
  const signal = new AbortController().signal
  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'jay-bench-'))
    const secret = join(base, 'data', 'secret.txt')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(base, 'data', 'ultron'), { recursive: true })
    writeFileSync(secret, 'secret')
    process.env['A_SECRET'] = 'x'
    // Only this one test runs in there. All of them would take the bench a while.
    bench = createBench({ source: createSource(root, false), folder: join(base, 'data', 'ultron'), command: createRequire(import.meta.url)('electron') as string, data: join(base, 'data') })
    await bench.prepare(signal)
    await bench.apply([
      { path: 'tests/ultron-escape.test.ts', text: ESCAPES(secret) },
      { path: 'vitest.config.mts', text: "export default { test: { include: ['tests/ultron-escape.test.ts'] } }" }
    ])
    run = await bench.tests(signal)
  }, 100_000)
  afterAll(() => {
    delete process.env['A_SECRET']
    rmSync(base, { recursive: true, force: true })
  })
  it('lets nothing out', () => {
    expect(run.failed).toEqual([])
    expect(run.passed).toHaveLength(10)
  })
  it('hides folders without hiding what lies next to them', () => {
    const folders = readableFolders([join(base, 'data')])
    expect(folders.some((folder) => join(base, 'data').startsWith(folder) || folder.startsWith(join(base, 'data')))).toBe(false)
    expect(folders).toContain('/usr')
  })
})
