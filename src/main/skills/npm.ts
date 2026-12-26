import { createHash } from 'node:crypto'
import { maxSatisfying, satisfies, valid, validRange } from 'semver'
import { LOCAL_ONLY } from '@shared/endpoint'
import { isRecord } from '@shared/fields'
import { PACKAGE, SKILL_LIMITS, type FoundPackage, type LockedPackage, type PackageUpdate } from '@shared/skills'
import { SkillError } from './error'
import { readArchive } from './tar'

const REGISTRY = 'https://registry.npmjs.org'
const SECONDS = 25
const MOST_ARCHIVE = 8 * 1024 * 1024
const MOST_LIST = 60 * 1024 * 1024
/** Everything one skill may bring along, unpacked. */
const MOST_TOTAL = 60 * 1024 * 1024

/** Licences that let people use, change and share. All are approved by the OSI, or give up every right. */
const FREE = new Set([
  'MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0', 'Zlib', 'MPL-2.0', 'Python-2.0', 'Artistic-2.0', 'BSL-1.0', 'WTFPL',
  'LGPL-2.1', 'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0', 'LGPL-3.0-only', 'LGPL-3.0-or-later', 'GPL-2.0', 'GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0', 'GPL-3.0-only', 'GPL-3.0-or-later', 'AGPL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'EPL-2.0'
])
export function isFreeLicence(licence: string): boolean {
  // "A OR B" leaves the choice, "A AND B" asks for both.
  return licence.replace(/[()]/g, '').split(/\s+OR\s+/i).some((part) => part.split(/\s+AND\s+/i).every((name) => FREE.has(name.replace(/\s+WITH\s+.*$/i, '').trim())))
}
const licenceOf = (value: unknown): string => {
  if (typeof value === 'string') return value.slice(0, 100)
  if (isRecord(value) && typeof value['type'] === 'string') return value['type'].slice(0, 100)
  if (Array.isArray(value)) return value.map(licenceOf).join(' OR ').slice(0, 100)
  return ''
}

interface Release {
  version: string
  licence: string
  integrity: string
  tarball: string
  dependencies: Record<string, string>
  peers: Record<string, string>
  deprecated: boolean
}

export interface Unpacked {
  /** Where it goes below the working folder, such as `node_modules/a/node_modules/b`. */
  place: string
  name: string
  files: Map<string, Buffer>
}
export interface Installed {
  packages: Unpacked[]
  lock: LockedPackage[]
}

export interface Npm {
  search: (words: string, signal: AbortSignal) => Promise<FoundPackage[]>
  /** The start of a package's own instructions. */
  readme: (name: string, signal: AbortSignal) => Promise<string>
  /** Works out every package that is needed, checks each and unpacks it in memory. With a lock, exactly those versions. */
  resolve: (names: string[], signal: AbortSignal, lock?: LockedPackage[]) => Promise<Installed>
  updates: (lock: LockedPackage[], signal: AbortSignal) => Promise<PackageUpdate[]>
}

/** Archives that were downloaded before, by fingerprint, so a skill can be changed and tested without the internet. */
export interface Archives {
  get: (integrity: string) => Promise<Uint8Array | null>
  put: (integrity: string, bytes: Uint8Array) => Promise<void>
}

const texts = (value: unknown): Record<string, string> => (isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {})

function readRelease(value: unknown): Release | null {
  if (!isRecord(value) || !isRecord(value['dist'])) return null
  const { integrity, tarball } = value['dist']
  const { version } = value
  if (typeof version !== 'string' || !valid(version) || typeof integrity !== 'string' || typeof tarball !== 'string') return null
  const optional = isRecord(value['peerDependenciesMeta']) ? value['peerDependenciesMeta'] : {}
  const peers = Object.fromEntries(Object.entries(texts(value['peerDependencies'])).filter(([name]) => !(isRecord(optional[name]) && optional[name]['optional'] === true)))
  const skip = texts(value['optionalDependencies'])
  const dependencies = Object.fromEntries(Object.entries(texts(value['dependencies'])).filter(([name]) => !(name in skip)))
  return { version, licence: licenceOf(value['license']), integrity, tarball, dependencies, peers, deprecated: typeof value['deprecated'] === 'string' && value['deprecated'] !== '' }
}

/** The npm registry over its public addresses. It gets package names and search words, never anything about the user. */
export function createNpm({ fetch, archives, localOnly, blocked = () => null }: { fetch: typeof globalThis.fetch; archives: Archives; localOnly: () => boolean; blocked?: () => string | null }): Npm {
  const lists = new Map<string, { latest: string; releases: Map<string, Release> }>()

  async function load(path: string, signal: AbortSignal, most: number, init: RequestInit = {}): Promise<Buffer> {
    if (localOnly()) throw new SkillError(LOCAL_ONLY)
    const reason = blocked()
    if (reason) throw new SkillError(reason)
    let response: Response
    try {
      response = await fetch(path, { ...init, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(SECONDS * 1000)]) })
    } catch {
      signal.throwIfAborted()
      throw new SkillError('The npm registry can’t be reached. Check your internet connection, or build the skill without packages.')
    }
    if (response.status === 404) throw new SkillError('npm has no such package.')
    if (!response.ok || !response.body) throw new SkillError(`The npm registry answered with an error (${response.status}).`)
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.length
      if (size > most) throw new SkillError('This package is too large for a skill.')
      parts.push(part)
    }
    return Buffer.concat(parts)
  }
  const loadJson = async (path: string, signal: AbortSignal, init?: RequestInit): Promise<unknown> => {
    const text = await load(`${REGISTRY}${path}`, signal, MOST_LIST, init)
    try {
      return JSON.parse(text.toString('utf8')) as unknown
    } catch {
      throw new SkillError('The npm registry’s answer can’t be read.')
    }
  }

  async function releasesOf(name: string, signal: AbortSignal): Promise<{ latest: string; releases: Map<string, Release> }> {
    if (!PACKAGE.test(name)) throw new SkillError(`“${name.slice(0, 80)}” isn’t the name of a package.`)
    const known = lists.get(name)
    if (known) return known
    const value = await loadJson(`/${name.replace('/', '%2f')}`, signal)
    if (!isRecord(value) || !isRecord(value['versions'])) throw new SkillError(`npm has nothing to install for “${name}”.`)
    const releases = new Map(Object.values(value['versions']).flatMap((entry) => {
      const release = readRelease(entry)
      return release ? [[release.version, release] as const] : []
    }))
    const tags = isRecord(value['dist-tags']) ? value['dist-tags'] : {}
    const list = { latest: typeof tags['latest'] === 'string' ? tags['latest'] : '', releases }
    lists.set(name, list)
    return list
  }

  async function pick(name: string, range: string, signal: AbortSignal): Promise<Release> {
    const { latest, releases } = await releasesOf(name, signal)
    const newest = releases.get(latest)
    if ((range === '' || range === 'latest' || validRange(range)) && newest && (range === '' || range === 'latest' || satisfies(latest, range))) return newest
    if (!validRange(range)) throw new SkillError(`“${name}” is asked for in a way JAY doesn’t support (${range.slice(0, 60)}).`)
    const all = [...releases.values()]
    const best = maxSatisfying(all.filter(({ deprecated }) => !deprecated).map(({ version }) => version), range) ?? maxSatisfying(all.map(({ version }) => version), range)
    const release = best ? releases.get(best) : undefined
    if (!release) throw new SkillError(`There is no version of “${name}” that fits ${range.slice(0, 60)}.`)
    return release
  }

  /** The archive, from here or from npm, but only with the right fingerprint. */
  async function archive(name: string, { integrity, tarball }: Pick<Release, 'integrity' | 'tarball'>, signal: AbortSignal): Promise<Uint8Array> {
    const wanted = integrity.split(/\s+/).find((entry) => entry.startsWith('sha512-'))
    if (!wanted) throw new SkillError(`“${name}” has no fingerprint JAY can check.`)
    const isRight = (bytes: Uint8Array): boolean => `sha512-${createHash('sha512').update(bytes).digest('base64')}` === wanted
    const kept = await archives.get(wanted)
    if (kept && isRight(kept)) return kept
    if (!tarball.startsWith(`${REGISTRY}/`)) throw new SkillError(`“${name}” wants to be loaded from somewhere other than npm.`)
    const bytes = await load(tarball, signal, MOST_ARCHIVE)
    if (!isRight(bytes)) throw new SkillError(`The download of “${name}” doesn’t match its fingerprint, so JAY threw it away.`)
    await archives.put(wanted, bytes)
    return bytes
  }

  /** Known weaknesses, from GitHub's public list. Serious ones stop the package. */
  async function warnings(versions: Map<string, Set<string>>, signal: AbortSignal): Promise<Map<string, string[]>> {
    const body = JSON.stringify(Object.fromEntries([...versions].map(([name, list]) => [name, [...list]])))
    const value = await loadJson('/-/npm/v1/security/advisories/bulk', signal, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    const found = new Map<string, string[]>()
    if (!isRecord(value)) return found
    for (const [name, list] of Object.entries(value)) {
      for (const entry of Array.isArray(list) ? list.filter(isRecord) : []) {
        const { title, severity, vulnerable_versions: range } = entry
        if (typeof range !== 'string') continue
        for (const version of versions.get(name) ?? []) {
          if (!satisfies(version, range)) continue
          if (severity === 'high' || severity === 'critical') throw new SkillError(`“${name}” ${version} has a serious known weakness (${String(title).slice(0, 120)}), so JAY doesn’t use it.`)
          found.set(`${name}@${version}`, [...(found.get(`${name}@${version}`) ?? []), `${String(severity)}: ${String(title).slice(0, 160)}`])
        }
      }
    }
    return found
  }

  return {
    async search(words, signal) {
      const value = await loadJson(`/-/v1/search?size=12&text=${encodeURIComponent(words.slice(0, 100))}`, signal)
      const list = isRecord(value) && Array.isArray(value['objects']) ? value['objects'].filter(isRecord) : []
      return list.flatMap(({ package: entry, downloads }) => {
        if (!isRecord(entry) || typeof entry['name'] !== 'string' || !PACKAGE.test(entry['name'])) return []
        const licence = licenceOf(entry['license'])
        const weekly = isRecord(downloads) && typeof downloads['weekly'] === 'number' ? downloads['weekly'] : 0
        return [{
          name: entry['name'],
          version: String(entry['version']).slice(0, 40),
          about: String(entry['description'] ?? '').replace(/\s+/g, ' ').slice(0, 200),
          licence: licence || 'none',
          weekly,
          refused: !isFreeLicence(licence) ? 'No open-source licence that JAY knows' : weekly < 500 ? 'Hardly anyone uses it' : null
        }]
      })
    },
    async readme(name, signal) {
      const files = readArchive(await archive(name, await pick(name, 'latest', signal), signal))
      const file = [...files.keys()].find((path) => /^readme(?:\.md|\.markdown|\.txt)?$/i.test(path))
      return file ? (files.get(file)?.toString('utf8') ?? '') : ''
    },
    async resolve(names, signal, lock) {
      const packages: Unpacked[] = []
      const locked = new Map<string, LockedPackage>()
      /** What sits in each `node_modules`, by its place. */
      const placed = new Map<string, Map<string, string>>([['', new Map()]])
      const queue: { name: string; range: string; parents: string[]; direct: boolean }[] = names.map((entry) => {
        const at = entry.lastIndexOf('@')
        const [name, range] = at > 0 ? [entry.slice(0, at), entry.slice(at + 1)] : [entry, 'latest']
        const exact = lock?.find((known) => known.direct && known.name === name)
        return { name, range: at > 0 ? range : (exact?.version ?? 'latest'), parents: [''], direct: true }
      })
      let total = 0
      for (let next = queue.shift(); next; next = queue.shift()) {
        signal.throwIfAborted()
        const { name, range, parents, direct } = next
        // As Node looks for it: from the innermost folder outwards.
        const nearest = parents.map((parent) => placed.get(parent)?.get(name)).find((version) => version !== undefined)
        if (nearest !== undefined && (range === 'latest' || !validRange(range) || satisfies(nearest, range))) continue
        const pinned = lock?.find((known) => known.name === name && (range === 'latest' || !validRange(range) || satisfies(known.version, range)))
        const release: Release = pinned
          ? ((await archives.get(pinned.integrity)) && offlineRelease(pinned)) || (await pick(name, pinned.version, signal))
          : await pick(name, range, signal)
        if (pinned && release.integrity !== pinned.integrity && !release.integrity.split(/\s+/).includes(pinned.integrity)) throw new SkillError(`“${name}” ${pinned.version} is no longer the package it was, so JAY doesn’t use it.`)
        if (placed.size > SKILL_LIMITS.allPackages) throw new SkillError(`This needs more than ${SKILL_LIMITS.allPackages} packages, which is too much for one skill.`)
        const bytes = await archive(name, release, signal)
        const files = readArchive(bytes)
        const own = readOwn(files.get('package.json'))
        const licence = release.licence || own.licence
        if (!isFreeLicence(licence)) throw new SkillError(`“${name}” has no open-source licence that JAY knows (${licence || 'none'}).`)
        const size = [...files.values()].reduce((sum, file) => sum + file.length, 0)
        total += size
        if (total > MOST_TOTAL) throw new SkillError('These packages are too large for a skill.')
        // At the top if there is room. Another version next to it goes below whoever needs it.
        const parent = placed.get('')?.has(name) ? (parents[0] ?? '') : ''
        const place = `${parent ? `${parent}/` : ''}node_modules/${name}`
        placed.get(parent)?.set(name, release.version)
        placed.set(place, new Map())
        packages.push({ place, name, files })
        const integrity = release.integrity.split(/\s+/).find((entry) => entry.startsWith('sha512-')) ?? ''
        const before = locked.get(`${name}@${release.version}`)
        locked.set(`${name}@${release.version}`, { name, version: release.version, licence, integrity, bytes: size, direct: direct || before?.direct === true, warnings: before?.warnings ?? [] })
        const chain = parent === '' ? [place, ''] : [place, ...parents]
        for (const [needed, wanted] of Object.entries({ ...own.peers, ...own.dependencies })) queue.push({ name: needed, range: wanted, parents: chain, direct: false })
      }
      const list = [...locked.values()]
      if (list.length > 0 && !(lock && list.every((entry) => lock.some((known) => known.integrity === entry.integrity)) && localOnly())) {
        const versions = new Map<string, Set<string>>()
        for (const { name, version } of list) versions.set(name, (versions.get(name) ?? new Set()).add(version))
        const found = await warnings(versions, signal)
        for (const entry of list) entry.warnings = found.get(`${entry.name}@${entry.version}`) ?? []
      } else {
        for (const entry of list) entry.warnings = lock?.find((known) => known.integrity === entry.integrity)?.warnings ?? []
      }
      return { packages, lock: list.sort((a, b) => Number(b.direct) - Number(a.direct) || a.name.localeCompare(b.name)) }
    },
    async updates(lock, signal) {
      lists.clear()
      const direct = lock.filter((entry) => entry.direct)
      const all = await Promise.all(direct.map(async ({ name, version }) => ({ name, from: version, to: (await releasesOf(name, signal)).latest })))
      return all.filter(({ from, to }) => valid(to) !== null && to !== from && satisfies(to, `>${from}`))
    }
  }
}

/** A package that is on this computer already needs no question to npm. */
const offlineRelease = ({ version, licence, integrity }: LockedPackage): Release => ({ version, licence, integrity, tarball: '', dependencies: {}, peers: {}, deprecated: false })

/** What a package says about itself. Its scripts are never looked at, because nothing runs them. */
function readOwn(file: Buffer | undefined): { licence: string; dependencies: Record<string, string>; peers: Record<string, string> } {
  let value: unknown = null
  try {
    value = JSON.parse(file?.toString('utf8') ?? 'null')
  } catch {
    // Handled below, like a package without one.
  }
  if (!isRecord(value)) throw new SkillError('The package has no readable package.json.')
  const release = readRelease({ ...value, dist: { integrity: '-', tarball: '-' }, version: '0.0.0' })
  return { licence: licenceOf(value['license'] ?? value['licenses']), dependencies: release?.dependencies ?? {}, peers: release?.peers ?? {} }
}
