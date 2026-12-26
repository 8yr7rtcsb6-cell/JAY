import { constants } from 'node:fs'
import { access, link, lstat, mkdir, opendir, realpath, rename, rmdir, stat, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, join, parse, relative, sep } from 'node:path'
import type { FileKind, FoundFile } from '@shared/computer'
import { extensionOf, isOfKind, isReadable, OPENABLE } from '@shared/computerWords'
import { ComputerError } from './error'
import type { SavedFolder } from './store'

const MOST_RESULTS = 20
const MOST_LOOKED_AT = 300_000
const LONGEST_MS = 12_000
const DEEPEST = 14
const MOST_REFS = 2000

/** Full of files that nobody looks for by name. */
const SKIPPED = new Set(['node_modules', '__pycache__', 'venv', '$recycle.bin', 'system volume information', ...(process.platform === 'darwin' ? ['library'] : []), ...(process.platform === 'win32' ? ['appdata'] : [])])
/** Keys and passwords, whatever folder they are in. */
const SECRET = /^(?:id_(?:rsa|dsa|ecdsa|ed25519).*|.*\.(?:pem|key|p12|pfx|kdbx?|keychain(?:-db)?|ovpn|gpg|asc|jks|keystore|wallet)|(?:credentials|secrets?|passwords?|passwd|shadow|wallet)(?:\.[a-z0-9]+)?|(?:recovery|backup)[-_ ]?(?:codes?|keys?).*)$/i
const isHidden = (name: string): boolean => name.startsWith('.') || name.startsWith('~$')
const isKept = (name: string): boolean => isHidden(name) || SECRET.test(name)

const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const wordsOf = (text: string): string[] => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

interface Known {
  path: string
  /** Picked by the user in the system's own dialog, so it may be outside the approved folders. */
  picked: boolean
}
export interface Place {
  path: string
  root: SavedFolder
}

export interface Places {
  find: (words: string, kind: FileKind, signal?: AbortSignal) => Promise<{ files: FoundFile[]; more: boolean; cut: boolean }>
  /** The best matches for a name somebody wrote. More than one means JAY has to ask. */
  named: (name: string, options?: { readable?: boolean }) => Promise<FoundFile[]>
  /** Where a file is right now, checked again at every use. */
  locate: (ref: string) => Promise<Place & { picked: boolean }>
  remember: (path: string) => Promise<FoundFile>
  /** An approved folder, or one directly or further below it. */
  folder: (words: string | undefined) => Promise<Place>
  create: (inside: Place, name: string, parts: string[]) => Promise<string[]>
  rename: (file: Place, name: string) => Promise<string>
  move: (file: Place, to: Place) => Promise<string>
  /** Only ever takes back something JAY did itself. */
  putBack: (from: string, to: string) => Promise<void>
  removeEmpty: (paths: string[]) => Promise<void>
}

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
/** A single name that is safe on Windows, macOS and Linux. */
export function cleanName(name: string): string {
  const clean = name.normalize('NFC').trim().replace(/[. ]+$/, '')
  if (!clean || clean.length > 120 || /[\p{Cc}\p{Cf}/\\:*?"<>|]/u.test(clean) || isHidden(clean) || RESERVED.test(clean)) {
    throw new ComputerError(`“${name.slice(0, 60)}” can’t be used as a name. Leave out signs such as / \\ : * ? and dots at the start or end.`)
  }
  return clean
}

export const isInside = (path: string, root: string): boolean => {
  const way = relative(root, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && parse(way).root === '')
}
/** One file under two spellings. Never true for two files, or one of them would be lost. */
async function isSame(a: string, b: string): Promise<boolean> {
  if (a.toLowerCase() !== b.toLowerCase()) return false
  const [first, second] = await Promise.all([a, b].map((path) => lstat(path, { bigint: true }).catch(() => null)))
  return !!first && !!second && first.ino === second.ino && first.dev === second.dev && first.nlink === 1n
}
const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false)

export function createPlaces(folders: () => SavedFolder[]): Places {
  const known = new Map<string, Known>()

  const refFor = (path: string, picked = false): string => {
    const before = [...known].find(([, entry]) => entry.path === path)
    if (before) {
      if (picked) before[1].picked = true
      return before[0]
    }
    const ref = randomUUID()
    known.set(ref, { path, picked })
    const [oldest] = known.keys()
    if (known.size > MOST_REFS && oldest) known.delete(oldest)
    return ref
  }

  /** The approved folder a path is really in, after following links. The deepest one decides what is allowed. */
  const rootOf = async (path: string): Promise<SavedFolder | null> => {
    const matches: SavedFolder[] = []
    for (const folder of folders()) {
      const root = await realpath(folder.path).catch(() => null)
      if (!root || !isInside(path, root)) continue
      if (relative(root, path).split(sep).some((part) => part !== '' && isKept(part))) continue
      matches.push({ ...folder, path: root })
    }
    return matches.sort((a, b) => b.path.length - a.path.length)[0] ?? null
  }

  const describe = async (path: string, root: string, picked = false): Promise<FoundFile> => {
    const { mtimeMs, size } = await stat(path)
    const way = relative(root, dirname(path))
    return { ref: refFor(path, picked), name: basename(path), place: [basename(root) || root, ...way.split(sep)].filter(Boolean).join(' › '), changed: mtimeMs, bytes: size, readable: isReadable(path) }
  }

  /** Walks through approved folders without following links, so nothing leads out of them. */
  async function* walk(wanted: 'files' | 'folders', limits: { cut: boolean }, signal?: AbortSignal): AsyncGenerator<{ path: string; root: string }> {
    const started = Date.now()
    let count = 0
    const seen = new Set<string>()
    for (const folder of folders()) {
      const root = await realpath(folder.path).catch(() => null)
      if (!root) continue
      const waiting = [{ path: root, depth: 0 }]
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        if (seen.has(next.path)) continue
        seen.add(next.path)
        const entries = await opendir(next.path).catch(() => null)
        if (!entries) continue
        try {
          for await (const entry of entries) {
            signal?.throwIfAborted()
            if (++count > MOST_LOOKED_AT || Date.now() - started > LONGEST_MS) {
              limits.cut = true
              return
            }
            if (isKept(entry.name)) continue
            const path = join(next.path, entry.name)
            if (entry.isDirectory()) {
              if (SKIPPED.has(entry.name.toLowerCase()) || /\.(?:app|photoslibrary)$/i.test(entry.name)) continue
              if (wanted === 'folders') yield { path, root }
              if (next.depth < DEEPEST) waiting.push({ path, depth: next.depth + 1 })
            } else if (wanted === 'files' && entry.isFile()) yield { path, root }
          }
        } catch (error) {
          if (signal?.aborted) throw error
          // A folder that can't be read is skipped, the rest still counts.
        }
      }
    }
  }

  async function find(words: string, kind: FileKind, signal?: AbortSignal): ReturnType<Places['find']> {
    if (folders().length === 0) throw new ComputerError('You haven’t approved any folder yet. Add one under Computer, and I’ll look there.')
    const terms = wordsOf(words)
    const limits = { cut: false }
    const hits: { path: string; root: string; score: number; changed: number }[] = []
    for await (const { path, root } of walk('files', limits, signal)) {
      const name = basename(path)
      if (!isOfKind(name, kind)) continue
      const inName = plain(name)
      const around = plain(relative(root, path))
      if (!terms.every((term) => around.includes(term) || (term.length > 3 && term.endsWith('s') && around.includes(term.slice(0, -1))))) continue
      const score = terms.filter((term) => inName.includes(term)).length
      const { mtimeMs: changed } = await stat(path).catch(() => ({ mtimeMs: 0 }))
      hits.push({ path, root, score, changed })
    }
    hits.sort((a, b) => b.score - a.score || b.changed - a.changed)
    const files = await Promise.all(hits.slice(0, MOST_RESULTS).map(({ path, root }) => describe(path, root).catch(() => null)))
    return { files: files.filter((entry) => entry !== null), more: hits.length > MOST_RESULTS, cut: limits.cut }
  }

  const free = async (path: string): Promise<void> => {
    if (await exists(path)) throw new ComputerError(`“${basename(path)}” is already there. JAY never replaces a file or folder.`)
  }
  /** Moves without ever replacing: a link fails when the name is taken, and `rename` wouldn't. */
  const relocate = async (from: string, to: string): Promise<void> => {
    await free(to)
    try {
      await link(from, to)
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : ''
      if (code === 'EXDEV') throw new ComputerError('That folder is on another disk. JAY only moves files on the same one.')
      if (code === 'EEXIST') return free(to)
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'ENOSYS') throw error
      // Some disks, such as memory sticks, have no links.
      await free(to)
      return rename(from, to)
    }
    await unlink(from)
  }
  const mayChange = async (path: string): Promise<SavedFolder> => {
    const root = await rootOf(path)
    if (!root) throw new ComputerError('That isn’t in a folder you approved.')
    if (!root.change) throw new ComputerError(`JAY may only look in “${basename(root.path)}”. You can allow changes there under Computer.`)
    return root
  }

  return {
    find,
    async named(name, { readable = false } = {}) {
      const wanted = plain(name).trim()
      const extension = extensionOf(name)
      const noise = /\b(?:file|document|pdf|spreadsheet|presentation|photo|picture)s?\b/gi
      const words = extension ? name : name.replace(noise, ' ')
      const kind: FileKind = !extension && /\bpdf\b/i.test(name) ? 'pdf' : 'any'
      const { files } = await find(words, kind)
      const fitting = files.filter((entry) => (readable ? entry.readable : true))
      const exact = fitting.filter((entry) => plain(entry.name) === wanted || plain(entry.name.replace(/\.[^.]+$/, '')) === wanted)
      return exact.length > 0 ? exact : fitting
    },
    async locate(ref) {
      const entry = known.get(ref)
      if (!entry) throw new ComputerError('I’ve lost track of that file. Look for it again.')
      // Links were followed when it was found, so a different answer now means somebody swapped it.
      const path = await realpath(entry.path)
      const root = path === entry.path ? await rootOf(path) : null
      if (root) return { path, root, picked: entry.picked }
      if (entry.picked && path === entry.path) return { path, root: { id: '', path: dirname(path), change: false }, picked: true }
      throw new ComputerError('That file isn’t in a folder you approved any more.')
    },
    async remember(path) {
      const real = await realpath(path)
      return describe(real, dirname(real), true)
    },
    async folder(words) {
      const approved = folders()
      if (approved.length === 0) throw new ComputerError('You haven’t approved any folder yet. Add one under Computer first.')
      if (!words) {
        const open = approved.filter(({ change }) => change)
        if (open.length === 1 && open[0]) return { path: await realpath(open[0].path), root: open[0] }
        throw new ComputerError(open.length === 0
          ? 'JAY may only look in your folders so far. Allow changes in one of them under Computer.'
          : `In which folder? JAY may make changes in ${open.map(({ path }) => `“${basename(path)}”`).join(', ')}.`)
      }
      const wanted = plain(words).replace(/ folder$/, '').trim()
      const top = approved.filter(({ path }) => plain(basename(path)) === wanted)
      if (top.length === 1 && top[0]) return { path: await realpath(top[0].path), root: top[0] }
      const below: string[] = []
      for await (const { path } of walk('folders', { cut: false })) if (plain(basename(path)) === wanted) below.push(path)
      const [first, second] = below
      if (!first) throw new ComputerError(`I can’t find a folder called “${words}” in the ones you approved.`)
      if (second) throw new ComputerError(`There are several folders called “${words}”. Give the one you mean another name, or approve it by itself.`)
      const root = await rootOf(first)
      if (!root) throw new ComputerError('That isn’t in a folder you approved.')
      return { path: first, root }
    },
    async create(inside, name, parts) {
      await mayChange(inside.path)
      const path = join(inside.path, cleanName(name))
      const names = [...new Set(parts.map(cleanName))]
      await free(path)
      await mkdir(path)
      const made = [path]
      for (const part of names) {
        await mkdir(join(path, part))
        made.push(join(path, part))
      }
      return made
    },
    async rename(file, name) {
      await mayChange(file.path)
      const old = extname(file.path)
      const clean = cleanName(name)
      const next = extensionOf(clean) ? clean : `${clean}${old}`
      // Another ending turns a picture into a program for the system.
      if (extname(next).toLowerCase() !== old.toLowerCase()) throw new ComputerError(`The ending has to stay ${old || 'as it is'}, or the file may no longer open.`)
      const to = join(dirname(file.path), next)
      // On many systems only the case differs, and then the name counts as taken by the file itself.
      if (to !== file.path && (await isSame(file.path, to))) await rename(file.path, to)
      else await relocate(file.path, to)
      return to
    },
    async move(file, to) {
      await mayChange(file.path)
      await mayChange(to.path)
      if (dirname(file.path) === to.path) throw new ComputerError('It is in that folder already.')
      const target = join(to.path, basename(file.path))
      await relocate(file.path, target)
      return target
    },
    putBack: relocate,
    async removeEmpty(paths) {
      // Deepest first. `rmdir` refuses a folder with anything in it, which is what is wanted here.
      for (const path of paths.toReversed()) {
        await rmdir(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') throw new ComputerError(`There’s something in “${basename(path)}” now, so JAY leaves it.`)
          if (error.code !== 'ENOENT') throw error
        })
      }
    }
  }
}

/** Whether a folder may be approved at all. Returns why not. */
export async function whyNotFolder(path: string, own: string): Promise<string | null> {
  const real = await realpath(path)
  if (parse(real).root === real) return 'That’s the whole disk. Pick the folder you need instead.'
  if (/^(?:\/(?:etc|usr|bin|sbin|boot|dev|proc|sys|var|lib\w*|opt|root\/\.\w+|System|Library|Applications|private)(?:\/|$)|[a-z]:\\(?:windows|program ?data|program files.*?)(?:\\|$))/i.test(real) && !/^\/(?:var|private\/var)\/(?:home|folders|tmp)\//.test(real)) return 'That folder belongs to the system. JAY stays out of it.'
  if (isInside(real, own) || dirname(own) === real) return 'JAY’s own data is in there. Pick another folder.'
  if (isKept(basename(real))) return 'Hidden folders often hold keys and settings. JAY stays out of them.'
  await access(real, constants.R_OK)
  return null
}

export function whyNotOpen(name: string): string | null {
  const extension = extensionOf(name)
  if (OPENABLE.has(extension)) return null
  return extension
    ? `JAY doesn’t open .${extension} files, because it can’t be sure they only show something. You can open it in its folder yourself.`
    : 'JAY can’t tell what kind of file that is, so it doesn’t open it.'
}
