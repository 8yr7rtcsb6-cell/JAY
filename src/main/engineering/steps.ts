import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Safe } from '../security/safe'
import { SealError } from '../security/seal'
import { isRecord } from '../services/guards'
import { isOwnBody } from '../cad/keep'
import { WorkError } from './launch'

export interface StepStore {
  /** Keeps the file exactly as it came, with the bodies JAY read from it. */
  add: (original: Uint8Array, bodies: Uint8Array[]) => Promise<string>
  body: (source: string, index: number) => Promise<Uint8Array>
  /** The file as it came. */
  original: (source: string) => Promise<Uint8Array>
  /** Puts newly read bodies in place of the old ones. */
  renew: (source: string, bodies: Uint8Array[]) => Promise<void>
  remove: (source: string) => Promise<void>
  /** Every file of an import, for a backup. Empty when it isn't there. */
  files: (source: string) => Promise<{ name: string; bytes: Uint8Array }[]>
  /** Puts an import from a backup in place, unless it is here already. */
  adopt: (source: string, files: { name: string; bytes: Uint8Array }[]) => Promise<void>
}

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Refuses what can't be a STEP file, before JAY reads all of it. */
export function checkStep(bytes: Uint8Array): void {
  const start = Buffer.from(bytes.subarray(0, 400)).toString('latin1')
  if (!/^\uFEFF?(?:ï»¿)?\s*(?:\/\*[\s\S]*?\*\/\s*)*ISO-10303-21\s*;/.test(start)) {
    throw new WorkError(start.startsWith('PK') ? 'This is a compressed STEP file. Unpack it first, then import it.' : 'This isn’t a STEP file.')
  }
  const end = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 2000))).toString('latin1')
  if (!/END-ISO-10303-21\s*;/.test(end)) throw new WorkError('This STEP file is cut off. Copy or download it again.')
}

/** `steps/<id>` holds the original, sealed and read-only, and one exact body per part. */
export function createStepStore(folder: string, safe: Safe): StepStore {
  const gone = (error: unknown): never => {
    if (error instanceof SealError) throw new WorkError('The body behind this part was changed or damaged. Import the STEP file again.')
    throw new WorkError('The STEP file behind this part is gone from JAY’s library. Import it again.')
  }
  const indexOf = (original: string, bodies: Uint8Array[]): Uint8Array => Buffer.from(JSON.stringify({ original, bodies: bodies.map(hashOf) }))
  const readIndex = async (source: string): Promise<{ original: unknown; bodies: unknown[] }> => {
    const list: unknown = JSON.parse((await safe.read(join(folder, source, 'index.json')).catch(gone)).toString('utf8'))
    return isRecord(list) && Array.isArray(list['bodies']) ? { original: list['original'], bodies: list['bodies'] } : { original: null, bodies: [] }
  }

  return {
    async add(original, bodies) {
      const id = randomUUID()
      // Moved into place at the end, so a crash can't leave half of it under a valid name.
      const draft = join(folder, `${id}.draft`)
      try {
        await mkdir(draft, { recursive: true })
        const put = (name: string, bytes: Uint8Array): Promise<void> => safe.write(join(draft, name), bytes, { lands: join(folder, id, name) })
        await put('original.step', original)
        await chmod(join(draft, 'original.step'), 0o444)
        for (const [index, body] of bodies.entries()) await put(`body-${index}.brep`, body)
        await put('index.json', indexOf(hashOf(original), bodies))
        await rename(draft, join(folder, id))
      } catch (error) {
        await rm(draft, { recursive: true, force: true })
        throw error
      }
      return id
    },
    async body(source, index) {
      const { bodies } = await readIndex(source)
      const bytes = await safe.read(join(folder, source, `body-${index}.brep`)).catch(gone)
      // One of JAY's own is sealed too, so it is good even when a crash came before the new list.
      if (bodies[index] !== hashOf(bytes) && !isOwnBody(bytes)) throw new WorkError('The body behind this part was changed or damaged. Import the STEP file again.')
      return bytes
    },
    async original(source) {
      const { original } = await readIndex(source)
      const bytes = await safe.read(join(folder, source, 'original.step')).catch(gone)
      if (hashOf(bytes) !== original) throw new WorkError('The STEP file behind this part was changed or damaged. Import it again.')
      return bytes
    },
    async renew(source, bodies) {
      const { original, bodies: before } = await readIndex(source)
      if (before.length !== bodies.length) throw new WorkError('JAY’s CAD engine reads other bodies in this STEP file than FreeCAD did. Import the file again.')
      for (const [index, body] of bodies.entries()) await safe.write(join(folder, source, `body-${index}.brep`), body)
      await safe.write(join(folder, source, 'index.json'), indexOf(String(original), bodies))
    },
    remove: (source) => rm(join(folder, source), { recursive: true, force: true }),
    async files(source) {
      const names = await readdir(join(folder, source)).catch(() => [])
      return Promise.all(names.map(async (name) => ({ name, bytes: await safe.read(join(folder, source, name)) })))
    },
    async adopt(source, files) {
      if (await stat(join(folder, source)).catch(() => null)) return
      const draft = join(folder, `${source}.draft`)
      await rm(draft, { recursive: true, force: true })
      await mkdir(draft, { recursive: true })
      for (const { name, bytes } of files) await safe.write(join(draft, name), bytes, { lands: join(folder, source, name) })
      await rename(draft, join(folder, source))
    }
  }
}
