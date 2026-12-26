import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGuard, isRepairable } from '../launcher/guard.cjs'

const ID = '11111111-1111-4111-8111-111111111111'
let base = ''
let time = 1_000_000
const root = (): string => join(base, 'jay')
const folder = (): string => join(base, 'data', 'ultron')
const put = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const build = (name: string, at = join(root(), 'out')): string => {
  for (const file of ['main/index.js', 'preload/index.js', 'renderer/index.html']) put(join(at, file), `${name} ${file}`)
  return at
}
const running = (): string => readFileSync(join(root(), 'out/main/index.js'), 'utf8').split(' ')[0] ?? ''
const guard = (canRestore = true): ReturnType<typeof createGuard> => createGuard({ folder: folder(), root: root(), canRestore, now: () => time })
/** A start that ends in a crash. */
const crash = (): ReturnType<ReturnType<typeof createGuard>['begin']> => guard().begin()

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'jay-guard-'))
  build('one')
  put(join(root(), 'src/a.ts'), 'old')
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

describe('failed starts', () => {
  it('bring back the last version that worked, and only after three of them', () => {
    guard().begin()
    guard().healthy()
    build('two')
    for (let start = 0; start < 3; start++) expect(crash()).toMatchObject({ safe: false, last: null })
    expect(running()).toBe('two')
    expect(crash().last).toMatchObject({ what: 'restored', from: time })
    expect(running()).toBe('one')
  })
  it('end in safe mode when there is nothing to go back to, and never go in circles', () => {
    guard().healthy()
    build('two')
    for (let start = 0; start < 4; start++) crash()
    expect(running()).toBe('one')
    // Now the old one fails too. The new one is known to be bad, so it doesn't come back.
    const seen = Array.from({ length: 12 }, () => crash())
    expect(running()).toBe('one')
    expect(seen.at(-1)).toMatchObject({ safe: true, last: { what: 'safe' } })
  })
  it('don’t count when JAY was closed on purpose', () => {
    guard().healthy()
    build('two')
    for (let start = 0; start < 9; start++) {
      guard().begin()
      guard().ended()
    }
    expect(running()).toBe('two')
  })
  it('touch no build where JAY may not', () => {
    guard(false).healthy()
    expect(guard(false).versions()).toEqual([])
    for (let start = 0; start < 5; start++) guard(false).begin()
    expect(guard(false).begin().safe).toBe(true)
    expect(running()).toBe('one')
  })
  it('survive a damaged memory of earlier starts', () => {
    put(join(folder(), 'launch.json'), '{"starts": "many", "trial": {"repair": "../../x"}, "bad": 7')
    expect(guard().begin()).toEqual({ safe: false, last: null })
  })
  it('don’t bring back a kept version that was changed since', () => {
    guard().healthy()
    build('two')
    put(join(folder(), 'versions/good/out/main/index.js'), 'planted')
    expect(guard().candidate()).toBeNull()
    for (let start = 0; start < 4; start++) crash()
    expect(running()).toBe('two')
  })
})

describe('automatic restarts', () => {
  it('stop after three in ten minutes', () => {
    expect([1, 2, 3, 4].map(() => guard().mayRestart())).toEqual([true, true, true, false])
    expect(guard().restartsLeft()).toBe(0)
    time += 11 * 60_000
    expect(guard().mayRestart()).toBe(true)
  })
})

describe('a repair', () => {
  const files = [{ path: 'src/a.ts', text: 'new' }, { path: 'tests/ultron-a.test.ts', text: 'test' }]
  const install = (): void => {
    const next = build('two', join(base, 'next'))
    guard().backUp(ID, files, next)
    guard().install(ID, files, next)
  }
  const source = (): string => readFileSync(join(root(), 'src/a.ts'), 'utf8')

  it('is put in place with its build, and undone completely', () => {
    install()
    expect([source(), running(), existsSync(join(root(), 'tests/ultron-a.test.ts'))]).toEqual(['new', 'two', true])
    expect(guard().undo(ID)).toEqual([])
    expect([source(), running(), existsSync(join(root(), 'tests/ultron-a.test.ts'))]).toEqual(['old', 'one', false])
    expect(guard().state().trial).toBeNull()
  })
  it('is undone by itself when JAY doesn’t start with it', () => {
    install()
    expect(crash().last).toBeNull()
    expect(crash().last).toMatchObject({ what: 'undone', repair: ID, left: [] })
    expect([source(), running()]).toEqual(['old', 'one'])
  })
  it('stays when JAY was closed normally in between, and is kept once it has proven itself', () => {
    install()
    for (let start = 0; start < 4; start++) {
      guard().begin()
      guard().ended()
    }
    guard().healthy()
    expect(guard().versions()).toEqual([])
    guard().endTrial()
    expect(guard().versions()).toMatchObject([{ name: 'good' }])
    expect(running()).toBe('two')
  })
  it('leaves files alone that somebody changed since', () => {
    install()
    put(join(root(), 'src/a.ts'), 'mine')
    expect(guard().undo(ID)).toEqual(['src/a.ts'])
    expect(source()).toBe('mine')
  })
  it('doesn’t replace a build that was made later', () => {
    install()
    build('three')
    guard().undo(ID)
    expect(running()).toBe('three')
  })
  it('needs its backup, and reaches nothing outside of src and tests', () => {
    expect(() => guard().install(ID, files, join(base, 'next'))).toThrow('No backup')
    for (const path of ['../x.ts', 'src/../../x.ts', '/etc/x', 'package.json', 'launcher/guard.cjs', 'src\\..\\x']) {
      expect(isRepairable(path)).toBe(false)
      expect(() => guard().backUp(ID, [{ path, text: '' }], null)).toThrow('Not a file')
    }
    expect(() => guard().hasBackup('../../etc')).toThrow('Not a repair')
  })
  it('ends in safe mode when it can’t be undone', () => {
    install()
    rmSync(join(folder(), 'backups'), { recursive: true })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    crash()
    expect(crash()).toMatchObject({ safe: true, last: { what: 'safe' } })
    expect(guard().state().trial).toBeNull()
    vi.restoreAllMocks()
  })
  it('refuses a backup whose list was tampered with', () => {
    install()
    put(join(folder(), 'backups', ID, 'about.json'), JSON.stringify({ files: [{ path: '../data/x', before: null, after: '' }], build: null }))
    expect(() => guard().undo(ID)).toThrow('Not a file of a repair')
  })
})
