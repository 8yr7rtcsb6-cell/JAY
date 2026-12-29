import type {
  CadBody, CadDesign, Clash, Cut, DrawnView, Measurement, Shifts, StepImport, Target
} from '@shared/cad'
import type { MeshResult, MeshStep, WorkerId } from '@shared/engineering'
import type { CadEngine } from '../cad/client'
import { bodyKey, isOwnBody } from '../cad/keep'
import type { CadAnswer, CadTask } from '../cad/tasks'
import { readBodies, readClashes, readMeasurement, readMeshFacts, readMeshFactsList, readStepParts, readViews } from './results'
import { cancelled } from './launch'
import type { Finished, Job, Runner } from './runner'
import { checkStep, type StepStore } from './steps'
import type { Toolbox } from './toolbox'

export interface Workshop {
  /** Follows a design's recipe. A newer build replaces one that still runs. */
  build: (request: { design: CadDesign; cut: Cut | null }) => Promise<CadBody[]>
  measure: (request: { design: CadDesign; cut: Cut | null; targets: [Target, Target] }) => Promise<Measurement>
  clashes: (design: CadDesign) => Promise<Clash[]>
  draw: (request: { design: CadDesign; cut: Cut | null; shifts: Shifts }) => Promise<DrawnView[]>
  exportStep: (design: CadDesign) => Promise<Uint8Array<ArrayBuffer>>
  importStep: (bytes: Uint8Array) => Promise<StepImport>
  mesh: (request: { step: MeshStep; meshes: Uint8Array[] }) => Promise<MeshResult>
  /** Stops what runs and what waits. */
  cancel: (tool: WorkerId) => void
  cancelAll: () => void
  /** Ends the CAD engine. */
  close: () => void
}

interface Dependencies {
  run: Runner
  toolbox: Toolbox
  steps: StepStore
  /** Starts JAY’s own CAD engine. */
  createEngine: () => CadEngine
}

export function createWorkshop({ run, toolbox, steps, createEngine }: Dependencies): Workshop {
  const engine = createEngine()
  const queues: Record<WorkerId, Promise<unknown>> = { blender: Promise.resolve() }
  const waiting: Record<WorkerId, Set<AbortController>> = { blender: new Set() }
  let building: AbortController | null = null

  /** One job per program at a time, because each may want all of the processor and much memory. */
  function work<T>(
    job: Omit<Job, 'command' | 'signal'>,
    use: (finished: Finished) => T | Promise<T>,
    control = new AbortController()
  ): Promise<T> {
    const { tool } = job
    waiting[tool].add(control)
    const turn = queues[tool].then(async () => {
      if (control.signal.aborted) throw cancelled()
      const command = await toolbox.command(tool)
      return run({ ...job, command, signal: control.signal }, use)
    })
    const done = turn.finally(() => waiting[tool].delete(control))
    queues[tool] = done.catch(() => undefined)
    return done
  }

  /** One CAD task at a time, and the newest build is the only one that still matters. */
  let turn: Promise<unknown> = Promise.resolve()
  const cadJobs = new Set<AbortController>()
  function cad<T>(task: CadTask, use: (answer: CadAnswer) => T | Promise<T>, control = new AbortController()): Promise<T> {
    cadJobs.add(control)
    const keys = 'parts' in task ? task.parts.flatMap(({ features }) => features.flatMap((feature) => (feature.do === 'body' ? [bodyKey(feature)] : []))) : []
    const done = turn.then(async () => use(await engine.run(task, keys, bodyOf, control.signal))).finally(() => cadJobs.delete(control))
    turn = done.catch(() => undefined)
    return done
  }

  const rereading = new Map<string, Promise<void>>()
  /** Bodies from before JAY had its own engine are read again from the original file, which JAY kept. */
  async function bodyOf(key: string): Promise<Uint8Array> {
    const [source = '', index] = key.split('/')
    const bytes = await steps.body(source, Number(index))
    if (isOwnBody(bytes)) return bytes
    const again = rereading.get(source) ?? reread(source).finally(() => rereading.delete(source))
    rereading.set(source, again)
    await again
    return steps.body(source, Number(index))
  }
  /** On an engine of its own, because the other one is waiting for this. */
  async function reread(source: string): Promise<void> {
    const own = createEngine()
    try {
      const { files } = await own.run({ do: 'read', bytes: await steps.original(source) }, [], bodyOf, new AbortController().signal)
      await steps.renew(source, files)
    } finally {
      own.close()
    }
  }

  const cancel = (tool: WorkerId): void => waiting[tool].forEach((control) => control.abort())

  return {
    build({ design, cut }) {
      building?.abort()
      const control = new AbortController()
      building = control
      return cad({ do: 'build', parts: design.parts, cut }, ({ result, files: [bytes] }) => readBodies(result, bytes ?? new Uint8Array()), control)
    },
    measure: ({ design, cut, targets }) => cad({ do: 'measure', parts: design.parts, cut, targets }, ({ result }) => readMeasurement(result)),
    clashes: ({ parts }) => cad({ do: 'clashes', parts }, ({ result }) => readClashes(result)),
    draw: ({ design, cut, shifts }) => cad({ do: 'drawing', parts: design.parts, cut, shifts }, ({ result }) => readViews(result)),
    exportStep: ({ parts }) => cad({ do: 'step', parts }, ({ files: [bytes] }) => new Uint8Array(bytes ?? [])),
    async importStep(bytes) {
      checkStep(bytes)
      return cad({ do: 'read', bytes }, async ({ result, files }) => {
        const parts = readStepParts(result)
        return { source: await steps.add(bytes, files), parts, skipped: Number(result['skipped']) || 0 }
      })
    },
    mesh: ({ step, meshes }) =>
      work(
        {
          tool: 'blender',
          data: { ...step, meshes: meshes.length },
          files: Object.fromEntries(meshes.map((bytes, index) => [`mesh-${index}.stl`, bytes])),
          seconds: 180
        },
        async ({ result, file }) => ({
          stl: await file('result.stl'),
          before: readMeshFactsList(result['before']),
          after: readMeshFacts(result['after'])
        })
      ),
    cancel,
    cancelAll: () => {
      cancel('blender')
      cadJobs.forEach((control) => control.abort())
    },
    close: () => {
      cadJobs.forEach((control) => control.abort())
      engine.close()
    }
  }
}
