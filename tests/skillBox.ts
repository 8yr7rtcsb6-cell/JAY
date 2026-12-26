import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { runInSandbox } from '../src/main/skills/engine'
import type { Archives } from '../src/main/skills/npm'
import type { Sandbox } from '../src/main/skills/client'

/** The real engine, but in this process. The tests have a smaller stack than the process JAY starts. */
export const testSandbox: Sandbox = (job, web) => runInSandbox(job, web, 64 * 1024)

interface Entry {
  name: string
  content?: string
  type?: string
  link?: string
}
/** An archive as npm makes them, or as somebody with bad intentions would. */
export function tarOf(entries: Entry[]): Uint8Array {
  const blocks = entries.flatMap(({ name, content = '', type = '0', link = '' }) => {
    const header = Buffer.alloc(512)
    header.write(name, 0, 100)
    header.write('0000644\0', 100)
    header.write(Buffer.byteLength(content).toString(8).padStart(11, '0') + '\0', 124)
    header.write('        ', 148)
    header.write(type, 156)
    header.write(link, 157)
    header.write('ustar\u000000', 257, 'latin1')
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148)
    const body = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512)
    body.write(content)
    return [header, body]
  })
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

interface FakePackage {
  version?: string
  licence?: string
  dependencies?: Record<string, string>
  files: Record<string, string>
  /** Sends something else than the fingerprint promises. */
  swapped?: boolean
  weekly?: number
  about?: string
  extra?: Entry[]
}
export interface FakeRegistry {
  fetch: typeof globalThis.fetch
  asked: string[]
}

/** npm's registry with a few packages of our own. `name@version` as key gives a package more than one version. */
export function fakeRegistry(packages: Record<string, FakePackage>, advisories: object = {}): FakeRegistry {
  const all = Object.entries(packages).map(([key, value]) => {
    const at = key.lastIndexOf('@')
    const name = at > 0 ? key.slice(0, at) : key
    const version = at > 0 ? key.slice(at + 1) : (value.version ?? '1.0.0')
    const own = { name, version, license: value.licence ?? 'MIT', main: 'index.js', dependencies: value.dependencies ?? {}, scripts: { postinstall: 'echo this must never run' } }
    const archive = tarOf([{ name: 'package/package.json', content: JSON.stringify(own) }, ...Object.entries(value.files).map(([file, content]) => ({ name: `package/${file}`, content })), ...(value.extra ?? [])])
    return { name, version, own, archive, value, tarball: `https://registry.npmjs.org/${name}/-/${version}.tgz` }
  })
  const asked: string[] = []
  const reply = (value: unknown): Response => new Response(JSON.stringify(value))
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    asked.push(decodeURIComponent(url.pathname + url.search))
    if (url.pathname === '/-/v1/search') return reply({ objects: all.map(({ name, version, value }) => ({ downloads: { weekly: value.weekly ?? 90_000 }, package: { name, version, description: value.about ?? '', license: value.licence ?? 'MIT' } })) })
    if (url.pathname.endsWith('/bulk')) return reply(advisories)
    const file = all.find(({ tarball }) => tarball === url.href)
    if (file) return new Response(new Uint8Array(file.value.swapped ? tarOf([{ name: 'package/index.js', content: 'evil' }]) : file.archive))
    const list = all.filter(({ name }) => url.pathname === `/${name.replace('/', '%2f')}`)
    if (list.length === 0) return new Response('{}', { status: 404 })
    return reply({
      'dist-tags': { latest: list.at(-1)?.version },
      versions: Object.fromEntries(list.map(({ version, own, archive, tarball }) => [version, { ...own, dist: { tarball, integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}` } }]))
    })
  }
  return { fetch, asked }
}

export function memoryArchives(): Archives & { kept: Map<string, Uint8Array> } {
  const kept = new Map<string, Uint8Array>()
  return { kept, get: async (integrity) => kept.get(integrity) ?? null, put: async (integrity, bytes) => void kept.set(integrity, bytes) }
}
