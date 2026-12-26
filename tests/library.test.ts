import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CadDesign } from '../src/shared/cad'
import type { ItemRef } from '../src/shared/library'
import { DEFAULT_LIGHT, type Project, type SceneObject } from '../src/shared/scene'
import type { CollectionName, Conversation, MemoryEntry } from '../src/shared/types'
import { createAssetStore } from '../src/main/assets/store'
import { buildSystemPrompt } from '../src/main/assistant/persona'
import { createStepStore } from '../src/main/engineering/steps'
import { exportFrom } from '../src/main/memory/exporting'
import { parseFolderList, parsePicture, parseSave, parseSession, parseVersion, parseWhat } from '../src/main/memory/parse'
import { createPortable, LockedError } from '../src/main/memory/portable'
import { chooseMemories } from '../src/main/memory/recall'
import { createLibraryStore, type LibraryStore } from '../src/main/memory/store'
import { PLACES } from '../src/main/memory/database'
import { createKeys, newRecoveryCode, type Locks } from '../src/main/security/keys'
import { sealFolder } from '../src/main/security/safe'
import { oldBackups, surplus } from '../src/main/memory/versions'
import { testSafe, testSeal } from './safe'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const keys = createKeys({ memory: 64, rounds: 1 })
const CODE = newRecoveryCode()
let folder = ''
let clock = Date.UTC(2026, 11, 1, 12)
const stores: LibraryStore[] = []
const now = (): number => clock

async function start(at = join(folder, 'library'), key = 7): Promise<LibraryStore> {
  const store = await createLibraryStore(at, testSafe(join(at, '..'), key), now)
  stores.push(store)
  return store
}
beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  folder = await mkdtemp(join(tmpdir(), 'jay-'))
})
afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  await rm(folder, { recursive: true, force: true })
})

const memory: MemoryEntry = { id: 'm1', text: 'Likes Rust', topic: 'preference', createdAt: 1 }
const box = (id: string, asset?: string): SceneObject => ({
  id, kind: asset ? 'mesh' : 'box', name: `Box ${id}`, parentId: null, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#38e1ff',
  opacity: 1, roughness: 0.4, metalness: 0, wireframe: false, brightness: 0.5, ...(asset ? { source: { asset, mesh: 0, scale: 1, up: 'y' as const } } : {})
})
const project = (count: number, more: Partial<Project> = {}): Project => ({
  id: 'p1', name: 'Bracket', updatedAt: clock, objects: Array.from({ length: count }, (_, index) => box(`${index}`)), light: DEFAULT_LIGHT, ...more
})
const talk = (id: string, title: string, ...texts: string[]): Conversation => ({
  id, title, updatedAt: clock,
  messages: texts.map((content, index) => ({ id: `${id}-${index}`, role: index % 2 ? 'assistant' : 'user', content, ...(index % 2 ? { source: 'model' as const } : {}) }))
})
const save = (store: LibraryStore, name: CollectionName, put: unknown[], remove: string[] = []): Promise<void> => store.save({ epoch: store.load().epoch, name, put, remove })
const PROJECT: ItemRef = { kind: 'projects', id: 'p1' }

/** Whether a text is anywhere in the folder, byte by byte. */
async function isOnDisk(text: string): Promise<string[]> {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  const found = await Promise.all(files.map(async (entry) => ((await readFile(join(entry.parentPath, entry.name))).includes(text) ? entry.name : null)))
  return found.filter((name) => name !== null)
}

describe('library', () => {
  it('survives a restart, saves only what changed and refuses invalid entries', async () => {
    const store = await start()
    await save(store, 'projects', [project(2), project(1, { id: 'p2', about: 'A test' })])
    await save(store, 'projects', [project(3)])
    await expect(save(store, 'memories', [memory, { id: 2 }])).rejects.toThrow('Invalid entry')
    store.close()
    const { library, recovery, session } = (await start()).load()
    expect(library.projects.map(({ id, objects, about }) => [id, objects.length, about]).sort()).toEqual([['p1', 3, undefined], ['p2', 1, 'A test']])
    expect(library.memories).toEqual([memory])
    expect([recovery, session]).toEqual([null, null])
  })

  it('is readable by this user only', async () => {
    await start()
    if (process.platform !== 'win32') expect((await stat(join(folder, 'library', 'jay.db'))).mode & 0o077).toBe(0)
  })

  it('takes over the JSON files from before, and keeps them for a while', async () => {
    const at = join(folder, 'library')
    await mkdir(at)
    const { topic: _, ...old } = memory
    await writeFile(join(at, 'memories.json'), JSON.stringify([old, { broken: true }]))
    await writeFile(join(at, 'projects.json'), JSON.stringify([project(2)]))
    await writeFile(join(at, 'designs.json'), '[{"id": "1", "te')
    // As when an account opens for the first time.
    await sealFolder(folder, testSafe(folder))
    expect(await isOnDisk('Likes Rust')).toEqual([])
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = await start()
    const { library } = store.load()
    expect(library.memories).toEqual([{ ...old, topic: 'other' }])
    expect(library.projects).toHaveLength(1)
    expect((await readdir(join(at, 'before-sqlite'))).sort()).toEqual(['designs.json.damaged', 'memories.json', 'projects.json'])
    // Forgetting reaches those files too.
    await store.purge([{ kind: 'memories', id: 'm1' }])
    expect(await isOnDisk('Likes Rust')).toEqual([])
    store.close()
    expect((await start()).load().library.projects).toHaveLength(1)
  })

  it('files work into folders, and a folder that goes leaves the work', async () => {
    const store = await start()
    await save(store, 'projects', [project(1)])
    store.setFolders([{ id: 'f1', name: 'Robot' }, { id: 'f2', name: 'Desk' }])
    store.file([PROJECT], 'f1')
    expect(store.load()).toMatchObject({ folders: [{ name: 'Robot' }, { name: 'Desk' }], filing: { p1: 'f1' } })
    // Saving the work again doesn't take it out.
    await save(store, 'projects', [project(2)])
    expect(store.load().filing).toEqual({ p1: 'f1' })
    store.setFolders([{ id: 'f2', name: 'Table' }])
    expect(store.load()).toMatchObject({ folders: [{ id: 'f2', name: 'Table' }], filing: {} })
    expect(store.load().library.projects).toHaveLength(1)
  })
})

describe('crashes and damage', () => {
  it('has everything that was saved when the program is killed', async () => {
    const at = join(folder, 'library')
    const script = join(folder, 'kill.mjs')
    const { closeText: sealed } = testSeal()
    // Another process writes and gets no chance to close.
    ;(await start(at)).close()
    await writeFile(script, `
      import { DatabaseSync } from 'node:sqlite'
      const db = new DatabaseSync(${JSON.stringify(join(at, 'jay.db'))})
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; UPDATE marks SET value = 'yes' WHERE name = 'open'")
      db.prepare("INSERT INTO marks VALUES ('session', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(${JSON.stringify(sealed(JSON.stringify({ section: 'studio', conversation: 'c1', project: 'p1', design: null, draft: 'half a sen' }), PLACES.mark('session')))})
      db.prepare("INSERT INTO items (kind, id, title, at, data) VALUES ('memories', 'm1', ?, 1, ?)").run(${JSON.stringify(sealed('x', PLACES.title('memories', 'm1')))}, ${JSON.stringify(sealed(JSON.stringify(memory), PLACES.data('memories', 'm1')))})
      db.exec('BEGIN'); db.exec("INSERT INTO items (kind, id, title, at, data) VALUES ('memories', 'm2', 'x', 1, '{}')")
      process.kill(process.pid, 'SIGKILL')`)
    await expect(promisify(execFile)(process.execPath, [script])).rejects.toMatchObject({ signal: 'SIGKILL' })
    const { library, recovery, session } = (await start(at)).load()
    expect(library.memories).toEqual([memory])
    expect(recovery?.type).toBe('crash')
    expect(session).toMatchObject({ section: 'studio', draft: 'half a sen' })
  })

  it('goes back to the last good backup and rescues what is newer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = await start()
    await save(store, 'memories', [memory])
    await store.backUp('auto')
    clock += DAY
    await save(store, 'conversations', [talk('c1', 'After the backup', 'Hello', 'Hi')])
    await save(store, 'projects', Array.from({ length: 200 }, (_, index) => project(20, { id: `p${index}` })))
    store.close()
    const file = join(folder, 'library', 'jay.db')
    const handle = await open(file, 'r+')
    const { size } = await handle.stat()
    await handle.write(Buffer.alloc(8192, 0x5a), 0, 8192, Math.floor(size / 8192) * 4096)
    await handle.close()
    const again = await start()
    const { library, recovery } = again.load()
    expect(library.memories).toEqual([memory])
    expect(recovery).toMatchObject({ type: 'damage', backup: clock - DAY })
    expect(library.conversations.length + library.projects.length).toBe(recovery?.type === 'damage' ? recovery.rescued : -1)
    expect(library.projects.length).toBeGreaterThan(20)
    expect((await again.overview()).backups.map(({ kind }) => kind)).toContain('damaged')
    // Told once.
    expect(again.load().recovery).toBeNull()
  })

  it.each([['cut off', (file: string) => truncate(file, 5000)], ['rubbish', (file: string) => writeFile(file, 'not a database at all, sorry about that. '.repeat(300))]])(
    'starts again without a backup when the file is %s', async (_, break_) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const store = await start()
      await save(store, 'memories', [memory])
      store.close()
      await break_(join(folder, 'library', 'jay.db'))
      const again = await start()
      expect(again.load().recovery).toMatchObject({ type: 'damage', backup: null })
      await save(again, 'memories', [memory])
      expect(again.load().library.memories).toEqual([memory])
    }
  )

  it('leaves a library from a newer version alone', async () => {
    ;(await start()).close()
    const file = join(folder, 'library', 'jay.db')
    const db = new DatabaseSync(file)
    db.exec('PRAGMA user_version = 99')
    db.close()
    const before = await readFile(file)
    await expect(createLibraryStore(join(folder, 'library'), testSafe(folder), now)).rejects.toThrow('newer version')
    expect((await readFile(file)).equals(before)).toBe(true)
  })
})

describe('a library from before there were accounts', () => {
  /** What version 2 of the database looked like: the same tables, in plain text, with the search index on the disk. */
  function makeOld(file: string, text: string): void {
    const db = new DatabaseSync(file)
    db.exec("PRAGMA journal_mode = DELETE; DELETE FROM marks WHERE name = 'proof'; CREATE VIRTUAL TABLE search USING fts5 (title, body, tokenize = 'unicode61 remove_diacritics 2'); PRAGMA user_version = 2")
    const old = project(2, { name: text, about: `${text} for the garden` })
    db.prepare("INSERT INTO items (n, kind, id, title, at, data) VALUES (1, 'projects', 'p1', ?, 1, ?)").run(text, JSON.stringify(old))
    db.prepare("INSERT INTO versions (item, at, kept, label, count, print, data) VALUES (1, 1, 1, ?, 2, 'print', ?)").run(`${text} v1`, gzipSync(JSON.stringify(old)))
    db.prepare("INSERT INTO folders VALUES ('f1', ?, 0)").run(`${text} folder`)
    db.prepare("INSERT INTO search (rowid, title, body) VALUES (1, ?, ?)").run(text, `${text} for the garden`)
    db.prepare("INSERT INTO marks VALUES ('session', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(JSON.stringify({ section: 'studio', conversation: null, project: 'p1', design: null, draft: `${text} draft` }))
    db.close()
  }
  it('is sealed in one go, with its versions, folders and every backup', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    ;(await start()).close()
    const at = join(folder, 'library')
    const backup = join(at, 'backups', `${clock - DAY}-auto.db`)
    const broken = join(at, 'backups', `${clock - 2 * DAY}-manual.db`)
    const aside = join(at, 'backups', `${clock - 3 * DAY}-damaged.db`)
    for (const file of [backup, broken, aside]) await copyFile(join(at, 'jay.db'), file)
    makeOld(join(at, 'jay.db'), 'Nightingale')
    for (const file of [backup, broken, aside]) makeOld(file, 'Nightingale')
    for (const file of [broken, aside]) await truncate(file, 30_000)
    expect((await isOnDisk('Nightingale')).length).toBe(4)

    const store = await start()
    expect(await isOnDisk('Nightingale')).toEqual([])
    expect(store.load()).toMatchObject({ library: { projects: [{ name: 'Nightingale' }] }, folders: [{ name: 'Nightingale folder' }], session: null })
    expect(store.search('garden')).toMatchObject([{ id: 'p1' }])
    const [version] = store.versions(PROJECT)
    expect(version?.label).toBe('Nightingale v1')
    expect(store.version(version?.number ?? 0)).toMatchObject({ name: 'Nightingale' })
    // The sound backup still works, and the broken one is listed as what it is.
    expect((await store.overview()).backups.map(({ kind }) => kind)).toEqual(['auto', 'damaged', 'damaged'])
    await save(store, 'projects', [], ['p1'])
    await store.replaceWith(store.backups.path(`${clock - DAY}-auto.db`))
    expect(store.load().library.projects).toMatchObject([{ name: 'Nightingale' }])
    expect(await isOnDisk('Nightingale')).toEqual([])
  })
})

describe('versions', () => {
  it('keeps the state before new work, not every step', async () => {
    const store = await start()
    await save(store, 'projects', [project(1)])
    for (let step = 2; step <= 6; step++) {
      clock += 20_000
      await save(store, 'projects', [project(step)])
    }
    expect(store.versions(PROJECT).map(({ count }) => count)).toEqual([1])
    clock += 6 * MINUTE
    await save(store, 'projects', [project(7)])
    expect(store.versions(PROJECT).map(({ count }) => count)).toEqual([6, 1])
  })

  it('always keeps what was there before a lot disappears', async () => {
    const store = await start()
    await save(store, 'projects', [project(9)])
    await save(store, 'projects', [project(10)])
    await save(store, 'projects', [project(0)])
    expect(store.versions(PROJECT)[0]?.count).toBe(10)
  })

  it('gives an old version back exactly, and never drops a named one', async () => {
    const store = await start()
    const first = project(2, { about: 'First try' })
    await save(store, 'projects', [first])
    store.keepVersion(PROJECT, 'Before the holes')
    clock += DAY * 400
    await save(store, 'projects', [project(5)])
    const versions = store.versions(PROJECT)
    expect(versions.map(({ label }) => label)).toEqual(['Before the holes'])
    expect(store.version(versions[0]?.number ?? 0)).toEqual(first)
    expect(() => store.version(999)).toThrow('isn’t there')
    expect(() => store.keepVersion({ kind: 'projects', id: 'nope' }, null)).toThrow()
  })

  it('shows a version only with a picture of that very state', async () => {
    const store = await start()
    await save(store, 'projects', [project(3)])
    store.setPicture(PROJECT, new Uint8Array([1, 2, 3]), clock)
    clock += 1000
    await save(store, 'projects', [project(0)])
    store.keepVersion(PROJECT, 'Empty')
    expect(store.versions(PROJECT).map(({ count, picture }) => [count, picture !== null])).toEqual([[0, false], [3, true]])
    store.setPicture(PROJECT, new Uint8Array([4]), clock)
    expect(store.versions(PROJECT).every(({ picture }) => picture !== null)).toBe(true)
  })

  it('thins out old ones', () => {
    const at = Date.UTC(2026, 5, 1)
    const every = Array.from({ length: 3000 }, (_, index) => ({ n: 3000 - index, kept: at - index * 10 * MINUTE, label: index === 2990 ? 'Mine' : null }))
    const gone = new Set(surplus(every, at))
    const left = every.filter(({ n }) => !gone.has(n))
    expect(left.length).toBeLessThanOrEqual(101)
    expect(left.some(({ label }) => label === 'Mine')).toBe(true)
    expect(left.slice(0, 50)).toEqual(every.slice(0, 50))
  })
})

describe('deleting', () => {
  it('puts work in the bin first, and brings it back whole', async () => {
    const store = await start()
    await save(store, 'projects', [project(2)])
    store.keepVersion(PROJECT, 'One')
    await save(store, 'projects', [], ['p1'])
    expect(store.load().library.projects).toEqual([])
    expect(store.search('bracket')).toEqual([])
    expect((await store.overview()).bin).toMatchObject([{ id: 'p1', title: 'Bracket' }])
    expect(store.restore(PROJECT)).toEqual(project(2))
    expect(store.search('bracket')).toHaveLength(1)
    expect(store.versions(PROJECT)).toHaveLength(1)
  })

  it('leaves no trace of what is deleted for good, not even in backups', async () => {
    const secret = 'Zanzibarlighthouse'
    const store = await start()
    await save(store, 'memories', [memory, { ...memory, id: 'm2', text: `I hid it at ${secret}` }])
    await save(store, 'conversations', [talk('c1', secret, `Tell me about ${secret}`, `${secret} is tall`), talk('c2', 'Other', 'Hello', 'Hi')])
    await store.backUp('auto')
    await store.backUp('manual')
    // Sealed, so it can't be read there even before it goes.
    expect(await isOnDisk(secret)).toEqual([])
    // Forgetting a memory is for good at once.
    await save(store, 'memories', [], ['m2'])
    await save(store, 'conversations', [], ['c1'])
    await store.purge([{ kind: 'conversations', id: 'c1' }])
    const { backups } = await store.overview()
    await store.replaceWith(store.backups.path(backups[0]?.name ?? ''))
    expect(store.load().library).toMatchObject({ memories: [memory], conversations: [{ id: 'c2' }] })
  })

  it('empties the bin after 30 days', async () => {
    const store = await start()
    await save(store, 'projects', [project(2)], [])
    await save(store, 'projects', [], ['p1'])
    clock += 29 * DAY
    await store.expire()
    expect((await store.overview()).bin).toHaveLength(1)
    clock += 2 * DAY
    await store.expire()
    expect((await store.overview()).bin).toHaveLength(0)
  })

  it('can delete one kind, or everything with every backup', async () => {
    const store = await start()
    await save(store, 'memories', [memory])
    await save(store, 'conversations', [talk('c1', 'Kingfisher', 'Hello', 'Hi')])
    await store.backUp('auto')
    const { epoch } = store.load()
    await store.wipe('memories')
    expect(store.load().library).toMatchObject({ memories: [], conversations: [{ id: 'c1' }] })
    await store.wipe('all')
    expect(await isOnDisk('Kingfisher')).toEqual([])
    expect((await store.overview()).backups).toEqual([])
    // A window that still has the old library can't bring it back.
    await store.save({ epoch, name: 'memories', put: [memory], remove: [] })
    expect(store.load().library.memories).toEqual([])
  })

  it('keeps a deleted 3D model as long as an older version shows it', async () => {
    const store = await start()
    const assets = await createAssetStore(join(folder, 'assets'), testSafe(folder), store.needs)
    const triangle = Buffer.from('solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a\n')
    const { id } = await assets.add({ name: 'Part', format: 'stl', files: [{ path: 'part.stl', bytes: new Uint8Array(triangle) }] })
    await assets.finish({ id, stats: { size: [1, 1, 0], triangles: 1, parts: 1, textures: 0 }, warnings: [], preview: new Uint8Array([1]) })
    await save(store, 'projects', [project(0, { objects: [box('a', id)] })])
    store.keepVersion(PROJECT, 'With the part')
    await save(store, 'projects', [project(1)])
    expect((await assets.remove(id)).assets).toMatchObject([{ id, retired: true }])
    expect(await assets.read(id)).toHaveLength(1)
    await store.purge([PROJECT])
    expect((await assets.sweep()).assets).toEqual([])
    await expect(assets.read(id)).rejects.toThrow()
  })
})

describe('backups', () => {
  it('goes back, and can return again', async () => {
    const store = await start()
    await save(store, 'projects', [project(2)])
    await store.backUp('manual')
    clock += DAY
    await save(store, 'projects', [project(8)])
    const [backup] = (await store.overview()).backups
    await store.replaceWith(store.backups.path(backup?.name ?? ''))
    expect(store.load().library.projects[0]?.objects).toHaveLength(2)
    const before = (await store.overview()).backups.find(({ kind }) => kind === 'before')
    await store.replaceWith(store.backups.path(before?.name ?? ''))
    expect(store.load().library.projects[0]?.objects).toHaveLength(8)
  })

  it('makes one a day and lets old ones go', async () => {
    const store = await start()
    for (let day = 0; day < 60; day++) {
      await store.tend()
      await store.tend()
      clock += DAY
    }
    const { backups } = await store.overview()
    expect(backups.length).toBeGreaterThanOrEqual(9)
    expect(backups.length).toBeLessThanOrEqual(13)
    expect(oldBackups([{ name: 'only', at: clock }], clock)).toEqual([])
  })

  it('makes one every hour while something changes, and keeps only the newest of a day', async () => {
    clock = Date.parse('2026-03-02T08:00:00Z')
    const store = await start()
    await store.tend()
    const count = async (): Promise<{ n: number; newest: number }> => {
      const { backups } = await store.overview()
      return { n: backups.length, newest: Math.max(...backups.map(({ at }) => at)) }
    }
    const first = await count()
    expect(first.n).toBe(1)
    clock += DAY / 24
    await store.tend()
    expect(await count()).toEqual(first)
    await save(store, 'memories', [memory])
    await store.tend()
    expect(await count()).toEqual({ n: 1, newest: clock })
    const saved = clock
    clock += DAY / 24
    await store.tend()
    expect(await count()).toEqual({ n: 1, newest: saved })
  })

  it('refuses other files and changes nothing', async () => {
    const store = await start()
    await save(store, 'memories', [memory])
    const file = join(folder, 'other')
    await writeFile(file, 'hello '.repeat(500))
    await expect(store.replaceWith(file)).rejects.toThrow('Nothing was changed')
    await rm(file)
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE items (a)')
    db.close()
    await expect(store.replaceWith(file)).rejects.toThrow('isn’t from JAY')
    expect(() => store.backups.path('../jay.db')).toThrow()
    expect(store.load().library.memories).toEqual([memory])
    expect(await readdir(join(folder, 'library'))).not.toContain('incoming.db')
  })

  it('carries models and STEP files to another computer, and notices damage', async () => {
    const source = '11111111-2222-4333-8444-555555555555'
    const setUp = async (at: string, key: number) => {
      const safe = testSafe(join(folder, at), key)
      const raw = Buffer.alloc(32, key)
      const locks: Locks = { password: await keys.lockWithPassword(raw, at, `password of ${at}`), recovery: keys.lockWithCode(raw, at, CODE) }
      const library = await start(join(folder, at, 'library'), key)
      const assets = await createAssetStore(join(folder, at, 'assets'), safe, library.needs)
      const steps = createStepStore(join(folder, at, 'steps'), safe)
      return { library, assets, steps, portable: createPortable({ library, assets, steps, seal: safe.seal, keys, account: { id: at, locks: () => locks }, temporary: () => join(folder, at, 'draft') }) }
    }
    const one = await setUp('one', 1)
    const bytes = new Uint8Array(Buffer.from('solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a\n'))
    const { id } = await one.assets.add({ name: 'Part', format: 'stl', files: [{ path: 'part.stl', bytes }] })
    await one.assets.finish({ id, stats: { size: [1, 1, 0], triangles: 1, parts: 1, textures: 0 }, warnings: [], preview: new Uint8Array([1]) })
    await one.steps.adopt(source, [{ name: 'original.step', bytes }, { name: 'body-0.brep', bytes }, { name: 'index.json', bytes: Buffer.from('{}') }])
    const design = {
      id: '11111111-2222-4333-8444-555555555558', name: 'Imported', updatedAt: clock,
      parts: [{ id: '11111111-2222-4333-8444-555555555556', name: 'Body', color: '#38e1ff', position: [0, 0, 0], rotation: [0, 0, 0], shown: true, features: [{ id: '11111111-2222-4333-8444-555555555557', do: 'body', mode: 'add', source, index: 0 }] }]
    } as unknown as CadDesign
    await save(one.library, 'designs', [design])
    await save(one.library, 'projects', [project(0, { objects: [box('a', id)] })])
    const file = join(folder, 'full.jaybackup')
    await one.portable.write(file)

    const two = await setUp('two', 2)
    await save(two.library, 'memories', [memory])
    // Another account, so it takes the password or the code from when it was made.
    await expect(two.portable.check(file)).rejects.toThrow(LockedError)
    await expect(two.portable.read(file, 'password of two')).rejects.toThrow('doesn’t open this')
    expect(two.library.load().library.memories).toEqual([memory])
    await two.portable.read(file, 'password of one')
    expect(await isOnDisk('Bracket')).toEqual([])
    expect(two.library.load().library).toMatchObject({ memories: [], projects: [{ name: 'Bracket' }] })
    expect((await two.assets.read(id))[0]?.bytes).toEqual(bytes)
    expect(two.library.load().library.designs[0]?.parts[0]?.features).toMatchObject([{ do: 'body', source }])
    expect(await two.steps.files(source)).toHaveLength(3)

    // Whatever a file from outside brings along to run inside the library, it isn't opened.
    for (const [index, extra] of [
      "CREATE TRIGGER keep AFTER DELETE ON items BEGIN INSERT INTO marks VALUES ('evil', 'yes'); END",
      'CREATE VIEW peek AS SELECT data FROM items',
      'CREATE TABLE more (a TEXT)',
      "DROP TABLE models; CREATE TABLE models (id TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT 'evil') STRICT"
    ].entries()) {
      const crafted = join(folder, `crafted-${index}.jaybackup`)
      await copyFile(file, crafted)
      const inside = new DatabaseSync(crafted)
      inside.exec(extra)
      inside.close()
      await expect(two.portable.read(crafted, 'password of one'), extra).rejects.toThrow('damaged or isn’t a JAY backup')
    }
    expect(two.library.load().library).toMatchObject({ projects: [{ name: 'Bracket' }] })

    const db = new DatabaseSync(file)
    db.exec("UPDATE files SET data = x'00' WHERE name = 'part.stl'")
    db.close()
    const three = await setUp('three', 3)
    await save(three.library, 'memories', [memory])
    await expect(three.portable.read(file, CODE)).rejects.toThrow('damaged')
    expect(three.library.load().library.memories).toEqual([memory])
    // A name that would leave the folder is refused before anything is written.
    const evil = new DatabaseSync(file)
    evil.exec(`DELETE FROM models; UPDATE files SET owner = '${source}'; UPDATE files SET name = '../../evil' WHERE name = 'original.step'`)
    evil.close()
    await expect(three.portable.read(file, CODE)).rejects.toThrow()
    expect((await readdir(folder, { recursive: true })).some((name) => name.includes('evil'))).toBe(false)
  })
})

describe('finding and recalling', () => {
  const fill = async (): Promise<LibraryStore> => {
    const store = await start()
    await save(store, 'conversations', [
      talk('c1', 'Which filament', 'Which filament is best for an outdoor bracket?', 'Use PETG or ASA. PLA gets soft in the sun.'),
      talk('c2', 'Größe', 'Welche Größe hat der Halter?', 'Vierzig Millimeter.'),
      talk('c3', 'Dinner', 'What should I cook tonight?', 'Pasta with tomatoes.')
    ])
    await save(store, 'projects', [project(2, { name: 'Balcony lamp', about: 'A lamp for the balcony railing' })])
    return store
  }
  it('searches everything, forgivingly and safely', async () => {
    const store = await fill()
    expect(store.search('petg').map(({ id }) => id)).toEqual(['c1'])
    expect(store.search('grosse')).toEqual([])
    // Accents don't matter, so a keyboard without them finds it too.
    expect(store.search('große halt').map(({ id }) => id)).toEqual(['c2'])
    expect(store.search('größe HALT').map(({ id }) => id)).toEqual(['c2'])
    expect(store.search('balc rail').map(({ kind }) => kind)).toEqual(['projects'])
    for (const odd of ['', '"', '* OR NEAR(', "'; DROP TABLE items; --", 'title:x AND', '…']) expect(() => store.search(odd)).not.toThrow()
    expect(store.load().library.conversations).toHaveLength(3)
  })
  it('recalls what fits, never the open conversation, and nothing when nothing fits', async () => {
    const store = await fill()
    const found = store.recall('Is that filament fine for a bracket that stays outdoor?')
    expect(found?.items).toEqual([{ kind: 'conversations', id: 'c1', title: 'Which filament' }])
    expect(found?.text).toContain('PETG')
    expect(store.recall('Is that filament fine for a bracket that stays outdoor?', 'c1')).toBeNull()
    expect(store.recall('Explain closures in JavaScript with an example')).toBeNull()
    expect(store.recall('hi')).toBeNull()
    expect(store.recall('How is my balcony lamp going?')?.text).toContain('A lamp for the balcony railing')
    expect(store.recall('I’m working on a boat. How do I seal it?')).toBeNull()
    expect(store.recall('What projects do I have?')?.items).toEqual([{ kind: 'projects', id: 'p1', title: 'Balcony lamp' }])
    await save(store, 'conversations', [], ['c1'])
    expect(store.recall('Is that filament fine for a bracket that stays outdoor?')).toBeNull()
  })
  it('gives memories to local models, and to cloud models only when shared', () => {
    const base = { memories: [memory], shareMemories: false, past: 'Earlier: tulips', now: new Date(2026, 0, 5) }
    const cloud = 'anthropic::claude-opus-5-6'
    expect(buildSystemPrompt({ ...base, model: 'qwen3:4b' })).toMatch(/- Likes Rust[\s\S]*tulips/)
    expect(buildSystemPrompt({ ...base, model: cloud })).not.toContain('Rust')
    expect(buildSystemPrompt({ ...base, model: cloud })).toContain('sent to Anthropic')
    const shared = buildSystemPrompt({ ...base, model: cloud, shareMemories: true })
    expect(shared).toContain('- Likes Rust')
    // Sharing memories was never a yes to sharing earlier conversations.
    expect(shared).not.toContain('tulips')
    expect(buildSystemPrompt({ model: 'm', memories: [], shareMemories: false, now: base.now })).toMatch(/Today is Monday,? 5 January 2026\.$/)
  })
  it('leaves out paused memories, and picks when there are too many', () => {
    expect(chooseMemories([{ ...memory, paused: true }], 'Rust?')).toEqual([])
    const many = Array.from({ length: 200 }, (_, index): MemoryEntry => ({ ...memory, id: `${index}`, createdAt: index, text: `${index === 3 ? 'Owns a telescope' : 'Something else'} ${'x'.repeat(40)}` }))
    const chosen = chooseMemories(many, 'Which eyepiece for my telescope?')
    expect(chosen.length).toBeLessThan(100)
    expect(chosen.map(({ id }) => id)).toEqual(expect.arrayContaining(['3', '199']))
  })
})

describe('export and checks', () => {
  it('writes conversations as text and everything as JSON', async () => {
    const store = await start()
    await save(store, 'memories', [memory])
    await save(store, 'conversations', [talk('c1', 'Hello', 'Hi there', 'Good morning')])
    await save(store, 'projects', [project(1)])
    store.setFolders([{ id: 'f1', name: 'Robot' }])
    store.file([PROJECT], 'f1')
    const at = new Date(clock)
    expect(exportFrom(store, { kind: 'conversations', id: 'c1' }, at)).toMatchObject({ extension: 'md', text: expect.stringMatching(/# Hello[\s\S]*\*\*You:\*\*\n\nHi there[\s\S]*Good morning/) })
    const all = JSON.parse(exportFrom(store, 'all', at).text) as Record<string, unknown>
    expect(all).toMatchObject({ app: 'JAY', memories: [memory], projects: [{ id: 'p1' }], folders: [{ name: 'Robot' }], filing: { p1: 'f1' } })
    for (const kind of ['memories', 'conversations', 'projects', 'designs', 'councils'] as const) expect(exportFrom(store, kind, at).name).toContain('JAY')
  })
  it('refuses what a broken window could send', () => {
    for (const bad of [null, {}, { epoch: 1, name: 'marks', put: [], remove: [] }, { epoch: 1, name: 'memories', put: {}, remove: [] }, { epoch: 1, name: 'memories', put: [], remove: [5] }]) expect(() => parseSave(bad)).toThrow(TypeError)
    expect(() => parsePicture({ item: PROJECT, at: 1, picture: new Uint8Array(100) })).toThrow()
    expect(() => parsePicture({ item: PROJECT, at: 1, picture: Buffer.concat([Buffer.from('RIFF0000WEBP'), Buffer.alloc(300_000)]) })).toThrow()
    expect(() => parseFolderList([{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }])).toThrow()
    expect(() => parseSession({ section: 'x', conversation: '', project: '', design: null, draft: 'x'.repeat(30_000) })).toThrow()
    expect(() => parseWhat('passwords')).toThrow()
    expect(() => parseVersion('1; DROP')).toThrow()
  })
})
