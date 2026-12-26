import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface JsonFile {
  /** Null when there is no file yet, or when it was damaged. */
  read: () => Promise<unknown>
  write: (value: unknown) => Promise<void>
}

/** How the text is kept on the disk. */
export interface Codec {
  close: (text: string) => Uint8Array
  /** Fails when the content was changed. */
  open: (content: Buffer) => string
}

export function createJsonFile(file: string, codec: Codec | null = null, onDamage: () => void = () => undefined): JsonFile {
  let queue: Promise<void> = Promise.resolve()

  const save = async (content: string | Uint8Array): Promise<void> => {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    // Write then rename, so a crash cannot leave a half-written file. Only this user of the computer may read it.
    await writeFile(`${file}.tmp`, content, { mode: 0o600 })
    await rename(`${file}.tmp`, file)
  }

  return {
    async read() {
      let content: Buffer
      try {
        content = await readFile(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      try {
        return JSON.parse(codec ? codec.open(content) : content.toString('utf8')) as unknown
      } catch {
        // Set it aside so the next save cannot destroy what is left of it.
        console.warn(`[jay] ${file} is damaged, keeping it as ${file}.damaged`)
        await rename(file, `${file}.damaged`)
        onDamage()
        return null
      }
    },
    write(value) {
      const text = JSON.stringify(value, null, codec ? 0 : 2)
      const write = queue.then(() => save(codec ? codec.close(text) : text))
      queue = write.catch(() => undefined)
      return write
    }
  }
}
