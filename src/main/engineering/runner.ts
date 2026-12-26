import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorkerId } from '@shared/engineering'
import { isRecord } from '../services/guards'
import { cancelled, launch, WorkError } from './launch'

export interface Job {
  tool: WorkerId
  /** The program itself. */
  command: string
  /** Data only. What it may say is decided in `shared/cad.ts` and `shared/engineering.ts`. */
  data: Record<string, unknown>
  /** Files the worker reads, by name. */
  files?: Record<string, Uint8Array>
  seconds: number
  signal?: AbortSignal | undefined
}

export interface Finished {
  result: Record<string, unknown>
  /** A file the worker wrote. It is gone once `use` returns. */
  file: (name: string) => Promise<Uint8Array<ArrayBuffer>>
}

export type Runner = <T>(job: Job, use: (finished: Finished) => T | Promise<T>) => Promise<T>

const WORKERS: Record<WorkerId, { script: string; args: string[] }> = {
  freecad: { script: 'freecad_worker.py', args: ['freecad_worker.py'] },
  blender: {
    script: 'blender_worker.py',
    // No add-ons, no settings of the user, and no scripts from inside a file.
    args: ['--background', '--factory-startup', '--disable-autoexec', '--python', 'blender_worker.py']
  }
}
const MOST_BYTES = 400 * 1024 * 1024
/** A job may keep several processor cores busy, and each of them counts. */
const CORES = 8

/** What each refusal of a worker means. A worker sends only the code. */
const MESSAGES: Record<string, string> = {
  empty: 'There is nothing to show yet. Add a feature or show a part.',
  'nothing-there': 'There is no body yet for this feature to work on. Start with one that adds material.',
  'nothing-left': 'Nothing would be left of the part.',
  misses: 'This cut doesn’t touch the part.',
  'hole-misses': 'A hole is next to the part. Check its place and the side it starts from.',
  'head-too-small': 'The head has to be wider than the hole.',
  'profile-crosses': 'This outline crosses itself or has no area.',
  'slot-too-short': 'A slot has to be longer than it is wide.',
  'corner-too-large': 'The corner radius is too large for this outline.',
  'crosses-axis': 'The outline crosses the axis it turns around. Move it to one side.',
  'edge-gone': 'One of the picked edges isn’t there any more. Pick the edges again.',
  'no-edges': 'There is no edge like that on the part.',
  'size-too-large': 'This doesn’t fit on these edges. Try a smaller size or fewer edges.',
  'part-gone': 'The other part of this feature is gone or has no body yet.',
  circle: 'These parts are made from each other in a circle.',
  invalid: 'This would make a body that isn’t valid. Try slightly different sizes.',
  damaged: 'This body can’t be read any more. Import the STEP file again.',
  'section-misses': 'The section doesn’t go through the model.',
  'pick-gone': 'The model has changed. Pick again.',
  'too-detailed': 'This model has too much detail for JAY to show.',
  'too-many-parts': 'This file has more than 500 parts, which is more than JAY can take.',
  'no-solids': 'There is no solid body in this file, only surfaces or lines.',
  'needs-two': 'This needs at least two models.'
}

interface Options {
  /** Where the worker scripts are. */
  scripts: string
  /** Where each job gets its own empty folder. */
  temporary: string
}

/**
 * Runs one job in a program of its own, in a new folder that is deleted afterwards. A crash, an
 * endless calculation or a hostile file ends there, and never reaches JAY or the user's settings.
 */
export function createRunner({ scripts, temporary }: Options): Runner {
  return async (job, use) => {
    if (job.signal?.aborted) throw cancelled()
    await mkdir(temporary, { recursive: true })
    const folder = await mkdtemp(join(temporary, 'job-'))
    try {
      await mkdir(join(folder, 'home'))
      for (const script of ['guard.py', WORKERS[job.tool].script]) {
        // Read and written, because the original may sit inside an app archive that others can't open.
        await writeFile(join(folder, script), await readFile(join(scripts, script)))
      }
      for (const [name, bytes] of Object.entries(job.files ?? {})) await writeFile(join(folder, name), bytes)
      await writeFile(join(folder, 'job.json'), JSON.stringify({ ...job.data, seconds: job.seconds * CORES }))
      await launch({ command: job.command, args: WORKERS[job.tool].args, folder, seconds: job.seconds, signal: job.signal })

      const file = async (name: string): Promise<Uint8Array<ArrayBuffer>> => {
        const { size } = await stat(join(folder, name))
        if (size > MOST_BYTES) throw new WorkError(MESSAGES['too-detailed'] ?? '')
        return new Uint8Array(await readFile(join(folder, name)))
      }
      const text = await file('result.json').catch((error: unknown) => {
        if (error instanceof WorkError) throw error
        throw new WorkError('The program ended without a result. It may have run out of memory, or hit a bug on this model.')
      })
      let result: unknown
      try {
        result = JSON.parse(Buffer.from(text).toString('utf8'))
      } catch {
        result = null
      }
      if (!isRecord(result)) throw new WorkError('The program’s answer couldn’t be read.')
      if (result['ok'] !== true) {
        const { code, part, step, detail } = result
        if (typeof detail === 'string') console.warn(`[jay] ${job.tool}: ${detail.slice(0, 300)}`)
        throw new WorkError(
          (typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : undefined) ??
            'This step didn’t work. Try slightly different sizes.',
          {
            ...(typeof part === 'string' ? { part } : {}),
            ...(typeof step === 'number' ? { step } : {})
          }
        )
      }
      return await use({ result, file })
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
    }
  }
}
