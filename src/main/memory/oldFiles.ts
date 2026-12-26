import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Library } from '@shared/types'
import type { Safe } from '../security/safe'
import { COLLECTION_NAMES, parseList, PARSERS } from '../services/collections'

export const OLD_FOLDER = 'before-sqlite'

interface OldFiles {
  library: Library
  /** Moves the files aside, so they are read only once. */
  finish: () => Promise<void>
}

/** Before SQLite, each collection was a JSON file. Null when there are none. */
export async function importOldFiles(folder: string, safe: Safe): Promise<OldFiles | null> {
  let found = false
  const library: Library = { conversations: [], memories: [], projects: [], councils: [], designs: [] }
  const take = <Name extends keyof Library>(name: Name, saved: unknown): void => {
    library[name] = parseList<Library[Name][number]>(saved, PARSERS[name]) as Library[Name]
  }
  for (const name of COLLECTION_NAMES) {
    const file = join(folder, `${name}.json`)
    if (!(await stat(file).catch(() => null))) continue
    take(name, await safe.json(file).read())
    found = true
  }
  if (!found) return null
  return {
    library,
    async finish() {
      await mkdir(join(folder, OLD_FOLDER), { recursive: true })
      // Also what was set aside earlier, because it was damaged.
      const left = (await readdir(folder)).filter((name) => /\.json(?:\.damaged)?$/.test(name))
      for (const name of left) {
        // Sealed for the place it is in, so it is written anew.
        const from = join(folder, name)
        // A damaged one was set aside under a new name.
        const content = await safe.read(from).catch(() => safe.read(from, from.replace(/\.damaged$/, '')).catch(() => null))
        const to = join(folder, OLD_FOLDER, name)
        if (!content) await rename(from, to)
        else {
          await safe.write(to, content)
          await rm(from, { force: true })
        }
      }
    }
  }
}
