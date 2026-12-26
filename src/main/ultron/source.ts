import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { isRecord } from '../services/guards'
import { UltronError } from './error'

/** What JAY is made of. Everything else in the folder, such as notes or a `.env`, is never read or copied. */
const PARTS = ['src', 'tests', 'resources', 'launcher', 'scripts', 'supabase']
const ROOT_FILES = ['package.json', 'package-lock.json', 'electron.vite.config.ts', 'vitest.config.mts', 'tsconfig.json', 'tsconfig.base.json', 'tsconfig.node.json', 'tsconfig.web.json']
/** What a model may look at. */
const READABLE = /^(src|tests)\/.+\.(ts|tsx|css|html)$/
const TOOLS = ['typescript', 'vitest', 'electron-vite', 'electron']
const LONGEST_FILE = 400_000
const MOST_HITS = 30

export interface Hit {
  file: string
  line: number
  text: string
}

export interface Source {
  root: string
  /** Why repairs can't be made here, or null when they can. */
  missing: () => Promise<string | null>
  /** Every file a model may look at, with its path in the project. */
  list: () => Promise<string[]>
  read: (file: string) => Promise<string>
  search: (words: string) => Promise<Hit[]>
  /** Names of everything JAY has installed on purpose. */
  packages: () => Promise<string[]>
  /** One value for everything that is tested. When it changes, earlier results mean nothing. */
  fingerprint: () => Promise<string>
  copyTo: (folder: string) => Promise<void>
}

async function filesIn(root: string, folder: string): Promise<string[]> {
  const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(
    entries.map(async (entry) => {
      const name = `${folder}/${entry.name}`
      // A link could lead anywhere.
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) return []
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '__pycache__' ? [] : filesIn(root, name)
      return entry.isFile() ? [name] : []
    })
  )
  return found.flat().sort()
}

/** JAY's own source, for looking at and copying. Nothing here can change it. */
export function createSource(root: string, isPackaged: boolean): Source {
  const list = async (): Promise<string[]> => (await Promise.all(['src', 'tests'].map((part) => filesIn(root, part)))).flat().filter((file) => READABLE.test(file))

  const read = async (file: string): Promise<string> => {
    if (!READABLE.test(file) || file.includes('\\') || file.split('/').some((part) => part === '..' || part.startsWith('.'))) throw new UltronError(`“${file.slice(0, 80)}” isn’t part of JAY’s source.`)
    const path = join(root, file)
    const real = await realpath(path).catch(() => null)
    if (!real) throw new UltronError(`There is no file “${file.slice(0, 80)}”.`)
    if (real !== join(await realpath(root), ...file.split('/'))) throw new UltronError(`“${file.slice(0, 80)}” leads out of JAY’s folder.`)
    const text = await readFile(real, 'utf8')
    if (text.length > LONGEST_FILE) throw new UltronError(`“${file}” is too long to look at.`)
    return text
  }

  const about = (): Promise<unknown> => readFile(join(root, 'package.json'), 'utf8').then((text) => JSON.parse(text) as unknown, () => null)

  return {
    root,
    list,
    read,
    async packages() {
      const saved = await about()
      return isRecord(saved) ? ['dependencies', 'devDependencies'].flatMap((name) => Object.keys(isRecord(saved[name]) ? saved[name] : {})) : []
    },
    async missing() {
      if (isPackaged || root.split(sep).at(-1)?.endsWith('.asar')) return 'This is a finished build of JAY without its source, so there is no code to repair. Watching and recovery still work.'
      const saved = await about()
      if (!isRecord(saved) || saved['name'] !== 'jay') return 'JAY’s own source isn’t here.'
      const there = async (path: string): Promise<boolean> => (await lstat(join(root, path)).catch(() => null)) !== null
      if (!(await there('src/main/index.ts')) || !(await there('tests'))) return 'JAY’s source or its tests aren’t complete, so a repair couldn’t be checked.'
      for (const tool of TOOLS) if (!(await there(`node_modules/${tool}/package.json`))) return `The development tools aren’t installed (${tool} is missing). Run “npm install” in JAY’s folder.`
      return null
    },
    async search(words) {
      const wanted = words.trim().toLowerCase()
      if (wanted.length < 3) throw new UltronError('Search for at least three characters.')
      const hits: Hit[] = []
      for (const file of await list()) {
        const text = await read(file).catch(() => '')
        if (!text.toLowerCase().includes(wanted)) continue
        text.split('\n').forEach((line, index) => {
          if (hits.length < MOST_HITS && line.toLowerCase().includes(wanted)) hits.push({ file, line: index + 1, text: line.trim().slice(0, 160) })
        })
        if (hits.length >= MOST_HITS) break
      }
      return hits
    },
    async fingerprint() {
      const hash = createHash('sha256')
      const files = [...(await Promise.all(PARTS.map((part) => filesIn(root, part)))).flat(), ...ROOT_FILES]
      for (const file of files) hash.update(`${file}\0`).update(await readFile(join(root, file)).catch(() => '')).update('\0')
      return hash.digest('hex')
    },
    async copyTo(folder) {
      const files = (await Promise.all(PARTS.map((part) => filesIn(root, part)))).flat()
      const present = await Promise.all(ROOT_FILES.map(async (file) => ((await lstat(join(root, file)).catch(() => null))?.isFile() ? [file] : [])))
      for (const file of [...files, ...present.flat()]) {
        await mkdir(dirname(join(folder, file)), { recursive: true })
        await cp(join(root, file), join(folder, file))
      }
    }
  }
}
