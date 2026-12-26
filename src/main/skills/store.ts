import { createHash } from 'node:crypto'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecord } from '@shared/fields'
import { readCard, SKILL_LIMITS, STAGES, versionOf, type Invention, type LockedPackage, type Skill, type SkillVersion, type TestResult } from '@shared/skills'
import type { Safe } from '../security/safe'
import type { Archives } from './npm'

const ID = /^[0-9a-f-]{36}$/
const MOST_INVENTIONS = 15
/** Packages can be fetched again, so only the newest stay. */
const MOST_ARCHIVES = 150
const CARD_FILE = 'skill.json'
const SAVED_FILE = 'saved.json'
export const SKILL_FILE = /^(?:skill\.json|saved\.json|version-\d{1,6}\.js)$/
const bundleName = (n: number): string => `version-${n}.js`

/** Everything here is sealed with the account's key, so code that was changed outside JAY doesn't open any more. */
export interface SkillStore {
  skills: () => Skill[]
  inventions: () => Invention[]
  put: (skill: Skill, bundles?: { n: number; code: string }[]) => Promise<void>
  remove: (id: string) => Promise<void>
  bundle: (id: string, n: number) => Promise<string>
  keepInvention: (invention: Invention, bundle: string | null) => Promise<void>
  draftBundle: (id: string) => Promise<string>
  dropInvention: (id: string) => Promise<void>
  saved: (id: string) => Promise<unknown>
  save: (id: string, value: unknown) => Promise<void>
  archives: Archives
  /** For a full backup. */
  files: (id: string) => Promise<{ name: string; bytes: Uint8Array }[]>
  /** From a full backup: off and not approved, unless the skill is here already. */
  adopt: (id: string, files: { name: string; bytes: Uint8Array }[]) => Promise<void>
}

const text = (value: unknown, most: number): string => {
  if (typeof value !== 'string' || value.length > most) throw new Error('A skill has a text that isn’t allowed')
  return value
}
const whole = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('A skill has a number that isn’t allowed')
  return value
}
const list = (value: unknown, most: number): Record<string, unknown>[] => {
  if (!Array.isArray(value) || value.length > most || !value.every(isRecord)) throw new Error('A skill has a list that isn’t allowed')
  return value
}

function parseVersion(value: Record<string, unknown>): SkillVersion {
  return {
    n: whole(value['n']), at: whole(value['at']), note: text(value['note'], SKILL_LIMITS.request), by: text(value['by'], 200), card: readCard(value['card']),
    source: text(value['source'], SKILL_LIMITS.source), tests: text(value['tests'], SKILL_LIMITS.source),
    lock: list(value['lock'], SKILL_LIMITS.allPackages * 2).map((entry): LockedPackage => ({
      name: text(entry['name'], 214), version: text(entry['version'], 100), licence: text(entry['licence'], 200), integrity: text(entry['integrity'], 200), bytes: whole(entry['bytes']), direct: entry['direct'] === true,
      warnings: Array.isArray(entry['warnings']) ? entry['warnings'].slice(0, 20).map((warning) => text(warning, 400)) : []
    })),
    results: list(value['results'], 200).map((entry): TestResult => ({ name: text(entry['name'], 400), ok: entry['ok'] === true, by: entry['by'] === 'jay' ? 'jay' : 'skill', ...(typeof entry['error'] === 'string' ? { error: entry['error'].slice(0, 2000) } : {}) })),
    approved: value['approved'] === true
  }
}
/** Null for something that isn't a skill, or is from a newer JAY. */
export function parseSkill(value: unknown): Skill | null {
  if (!isRecord(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) return null
  try {
    const versions = list(value['versions'], SKILL_LIMITS.versions).map(parseVersion)
    const skill: Skill = { id: value['id'], versions, current: whole(value['current']), on: value['on'] === true, uses: whole(value['uses']), lastUsed: value['lastUsed'] === null ? null : whole(value['lastUsed']) }
    return versionOf(skill) ? skill : null
  } catch {
    return null
  }
}
/** They come from the sealed file only, so the shape is enough. What was at work when JAY closed isn't any more. */
function parseInvention(value: unknown): Invention | null {
  if (!isRecord(value) || typeof value['id'] !== 'string' || !ID.test(value['id']) || !isRecord(value['stages']) || !STAGES.every(({ id }) => isRecord((value['stages'] as Record<string, unknown>)[id])) || !Array.isArray(value['found'])) return null
  const invention = value as unknown as Invention
  return invention.state === 'working' ? { ...invention, state: 'stopped', problem: 'JAY was closed while it worked on this.' } : invention
}

export async function createSkillStore(folder: string, safe: Safe): Promise<SkillStore> {
  const index = safe.json(join(folder, 'index.json'))
  const loaded = await index.read()
  const record = isRecord(loaded) ? loaded : {}
  const read = <T>(value: unknown, parse: (entry: unknown) => T | null): T[] => (Array.isArray(value) ? value : []).flatMap((entry) => { const parsed = parse(entry); return parsed ? [parsed] : [] })
  let skills = read(record['skills'], parseSkill)
  let inventions = read(record['inventions'], parseInvention)
  const place = (id: string, name: string): string => {
    if (!ID.test(id)) throw new Error('This isn’t the id of a skill')
    return join(folder, 'code', id, name)
  }
  const write = async (id: string, name: string, content: Uint8Array): Promise<void> => {
    await mkdir(join(folder, 'code', id), { recursive: true, mode: 0o700 })
    await safe.write(place(id, name), content)
  }
  const drop = (id: string, name?: string): Promise<void> => rm(name ? place(id, name) : join(place(id, 'x'), '..'), { recursive: true, force: true })
  const save = (): Promise<void> => index.write({ skills, inventions })
  const packages = join(folder, 'packages')
  const archiveFile = (integrity: string): string => join(packages, `${createHash('sha256').update(integrity).digest('hex')}.tgz`)

  // Code without a skill, left behind by a crash.
  const known = new Set([...skills, ...inventions].map(({ id }) => id))
  for (const name of await readdir(join(folder, 'code')).catch((): string[] => [])) if (ID.test(name) && !known.has(name)) await drop(name)
  const kept = await Promise.all((await readdir(packages).catch((): string[] => [])).map(async (name) => ({ path: join(packages, name), at: (await stat(join(packages, name))).mtimeMs })))
  for (const { path } of kept.sort((a, b) => b.at - a.at).slice(MOST_ARCHIVES)) await rm(path, { force: true })

  return {
    skills: () => skills,
    inventions: () => inventions,
    async put(skill, bundles = []) {
      for (const { n, code } of bundles) await write(skill.id, bundleName(n), Buffer.from(code, 'utf8'))
      const before = skills.find(({ id }) => id === skill.id)
      skills = before ? skills.map((entry) => (entry === before ? skill : entry)) : [skill, ...skills]
      await save()
      for (const { n } of before?.versions ?? []) if (!versionOf(skill, n)) await drop(skill.id, bundleName(n))
    },
    async remove(id) {
      skills = skills.filter((entry) => entry.id !== id)
      await save()
      await drop(id)
    },
    bundle: async (id, n) => (await safe.read(place(id, bundleName(n)))).toString('utf8'),
    async keepInvention(invention, bundle) {
      if (bundle !== null) await write(invention.id, bundleName(0), Buffer.from(bundle, 'utf8'))
      const all = [invention, ...inventions.filter(({ id }) => id !== invention.id)]
      inventions = all.slice(0, MOST_INVENTIONS)
      await save()
      for (const { id } of all.slice(MOST_INVENTIONS)) await drop(id)
    },
    draftBundle: async (id) => (await safe.read(place(id, bundleName(0)))).toString('utf8'),
    async dropInvention(id) {
      inventions = inventions.filter((entry) => entry.id !== id)
      await save()
      await drop(id)
    },
    async saved(id) {
      return safe.json(place(id, SAVED_FILE)).read()
    },
    save: (id, value) => write(id, SAVED_FILE, Buffer.from(JSON.stringify(value), 'utf8')),
    archives: {
      get: (integrity) => safe.read(archiveFile(integrity)).catch(() => null),
      async put(integrity, bytes) {
        await mkdir(packages, { recursive: true, mode: 0o700 })
        await safe.write(archiveFile(integrity), bytes)
      }
    },
    async files(id) {
      const skill = skills.find((entry) => entry.id === id)
      if (!skill) return []
      const files = [{ name: CARD_FILE, bytes: Buffer.from(JSON.stringify(skill), 'utf8') as Uint8Array }]
      for (const { n } of skill.versions) files.push({ name: bundleName(n), bytes: await safe.read(place(id, bundleName(n))) })
      const data = await safe.read(place(id, SAVED_FILE)).catch(() => null)
      if (data) files.push({ name: SAVED_FILE, bytes: data })
      return files
    },
    async adopt(id, files) {
      if (skills.some((entry) => entry.id === id)) return
      const content = files.find(({ name }) => name === CARD_FILE)
      const skill = content ? parseSkill(JSON.parse(Buffer.from(content.bytes).toString('utf8'))) : null
      if (!skill || skill.id !== id || !files.every(({ name }) => SKILL_FILE.test(name)) || !skill.versions.every(({ n }) => files.some(({ name }) => name === bundleName(n)))) throw new Error('This backup has a skill JAY can’t read')
      for (const { name, bytes } of files) if (name !== CARD_FILE) await write(id, name, bytes)
      skills = [...skills, { ...skill, on: false, versions: skill.versions.map((version) => ({ ...version, approved: false })) }]
      await save()
    }
  }
}
