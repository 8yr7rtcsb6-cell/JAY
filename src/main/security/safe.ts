import { chmod, mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { createJsonFile, type JsonFile } from '../services/jsonFile'
import { isSealed, type Seal } from './seal'

/** One account's folder. Whatever is written through it is sealed with the account's key. */
export interface Safe {
  seal: Seal
  json: (file: string) => JsonFile
  /** Fails when the file was changed, or was moved here from somewhere else than `sealedAs`. */
  read: (file: string, sealedAs?: string) => Promise<Buffer>
  /** `lands` is where the file will be, when it is written somewhere else first. */
  write: (file: string, content: Uint8Array, options?: { lands?: string; fresh?: boolean }) => Promise<void>
}

export function createSafe(root: string, seal: Seal, onDamage: () => void = () => undefined): Safe {
  const place = (file: string): string => {
    const path = relative(root, file).split(sep).join('/')
    if (path === '' || path.startsWith('..')) throw new Error('This file is outside the account’s folder')
    return path
  }
  return {
    seal,
    json: (file) => createJsonFile(file, { close: (text) => seal.close(Buffer.from(text, 'utf8'), place(file)), open: (content) => seal.open(content, place(file)).toString('utf8') }, onDamage),
    async read(file, sealedAs = file) {
      const from = place(sealedAs)
      return seal.open(await readFile(file), from)
    },
    write: (file, content, { lands = file, fresh = false } = {}) => writeFile(file, seal.close(content, place(lands)), { mode: 0o600, ...(fresh ? { flag: 'wx' } : {}) })
  }
}

const DONE = 'sealed'
/** The database seals its own rows, see `memory/database.ts`. The rest lives no longer than a job. */
const LEFT_OUT = /(?:\.db(?:-wal|-shm|-journal|\.part)?|^jobs)$/

/**
 * Seals what older versions of JAY left readable. Each file is replaced in one step and only after
 * the sealed copy was opened again, so it can stop at any moment and go on the next time.
 */
export async function sealFolder(root: string, safe: Safe): Promise<void> {
  if (await safe.read(join(root, DONE)).then(() => true, () => false)) return
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (LEFT_OUT.test(entry.name)) continue
      if (entry.isDirectory()) await walk(path)
      else if (!entry.isFile()) continue
      else if (entry.name.endsWith('.sealing')) await rm(path, { force: true })
      else {
        const content = await readFile(path)
        if (isSealed(content)) continue
        const draft = `${path}.sealing`
        await safe.write(draft, content, { lands: path })
        const place = relative(root, path).split(sep).join('/')
        if (!safe.seal.open(await readFile(draft), place).equals(content)) throw new Error('A sealed copy didn’t match its original')
        const handle = await open(draft, 'r+')
        await handle.sync().finally(() => handle.close())
        // Windows doesn't replace a read-only file.
        await chmod(path, 0o600)
        await rename(draft, path)
      }
    }
  }
  await mkdir(root, { recursive: true, mode: 0o700 })
  await walk(root)
  await safe.write(join(root, DONE), Buffer.from('1'))
}

/** What JAY kept at the top of its folder before there were accounts. */
export const BEFORE_ACCOUNTS = [
  'library', 'assets', 'steps', 'forge', 'settings.json', 'plan.json', 'engineering.json', 'credentials.json', 'connections.json', 'usage.json',
  'requests.json', 'computer.json', 'activity.json', 'reminders.json', 'cloud-copy.json'
]

export async function hasOldWork(folder: string): Promise<boolean> {
  const names = await readdir(folder).catch((): string[] => [])
  return BEFORE_ACCOUNTS.some((name) => names.includes(name))
}

/** Moves everything from before into the first account. What is there already is never replaced. */
export async function moveOldWork(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true, mode: 0o700 })
  const old = await readdir(from)
  const own = await readdir(to)
  for (const name of old) {
    if (!BEFORE_ACCOUNTS.some((known) => name === known || name === `${known}.damaged`) || own.includes(name)) continue
    await rename(join(from, name), join(to, name))
  }
}

