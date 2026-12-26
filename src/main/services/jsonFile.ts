import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface JsonFile {
  /** Null when there is no file yet, or when it was damaged. */
  read: () => Promise<unknown>
  write: (value: unknown) => Promise<void>
}

interface Options {
  /** Only this user of the computer may read the file. */
  private?: boolean
}

export function createJsonFile(file: string, options: Options = {}): JsonFile {
  let queue: Promise<void> = Promise.resolve()

  const save = async (text: string): Promise<void> => {
    await mkdir(dirname(file), { recursive: true })
    // Write then rename, so a crash cannot leave a half-written file.
    await writeFile(`${file}.tmp`, text, options.private ? { mode: 0o600 } : {})
    await rename(`${file}.tmp`, file)
  }

  return {
    async read() {
      try {
        return JSON.parse(await readFile(file, 'utf8')) as unknown
      } catch (error) {
        if (error instanceof SyntaxError) {
          // Set it aside so the next save cannot destroy what is left of it.
          console.warn(`[jay] ${file} is damaged, keeping it as ${file}.damaged`)
          await rename(file, `${file}.damaged`)
          return null
        }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    write(value) {
      const text = JSON.stringify(value, null, 2)
      const write = queue.then(() => save(text))
      queue = write.catch(() => undefined)
      return write
    }
  }
}
