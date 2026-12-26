import type {
  CadBody, CadDesign, Clash, Cut, DrawnView, Measurement, Shifts, StepImport, Target
} from '@shared/cad'
import type { MeshResult, MeshStep, WorkerId } from '@shared/engineering'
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
}

interface Dependencies {
  run: Runner
  toolbox: Toolbox
  steps: StepStore
}

export function createWorkshop({ run, toolbox, steps }: Dependencies): Workshop {
  const queues: Record<WorkerId, Promise<unknown>> = { freecad: Promise.resolve(), blender: Promise.resolve() }
  const waiting: Record<WorkerId, Set<AbortController>> = { freecad: new Set(), blender: new Set() }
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

  /** The recipe as the worker reads it: bodies from STEP files are handed over as files. */
  async function recipe(design: CadDesign, shifts: Shifts = {}): Promise<{ design: object; files: Record<string, Uint8Array> }> {
    const files: Record<string, Uint8Array> = {}
    const names = new Map<string, string>()
    const parts = []
    for (const part of design.parts) {
      const features = []
      for (const feature of part.features) {
        if (feature.do !== 'body') {
          features.push(feature)
          continue
        }
        const { source, index } = feature
        const key = `${source}/${index}`
        const name = names.get(key) ?? `body-${names.size}.brep`
        if (!names.has(key)) {
          names.set(key, name)
          files[name] = await steps.body(source, index)
        }
        features.push({ do: 'body', mode: feature.mode, file: name })
      }
      parts.push({ ...part, features, shift: shifts[part.id] ?? [0, 0, 0] })
    }
    return { design: { parts }, files }
  }

  async function cad<T>(
    data: Record<string, unknown>,
    design: CadDesign,
    use: (finished: Finished) => T | Promise<T>,
    more: { shifts?: Shifts; control?: AbortController } = {}
  ): Promise<T> {
    const ready = await recipe(design, more.shifts)
    return work({ tool: 'freecad', data: { ...data, design: ready.design }, files: ready.files, seconds: 120 }, use, more.control)
  }

  const cancel = (tool: WorkerId): void => waiting[tool].forEach((control) => control.abort())

  return {
    build({ design, cut }) {
      building?.abort()
      const control = new AbortController()
      building = control
      return cad(
        { task: 'build', ...(cut ? { cut } : {}) },
        design,
        async ({ result, file }) => readBodies(result, await file('result.bin')),
        { control }
      )
    },
    measure: ({ design, cut, targets }) =>
      cad({ task: 'measure', targets, ...(cut ? { cut } : {}) }, design, ({ result }) => readMeasurement(result)),
    clashes: (design) => cad({ task: 'clashes' }, design, ({ result }) => readClashes(result)),
    draw: ({ design, cut, shifts }) =>
      cad(
        { task: 'drawing', views: ['front', 'top', 'right', 'iso'], ...(cut ? { cut } : {}) },
        design,
        ({ result }) => readViews(result),
        { shifts }
      ),
    exportStep: (design) => cad({ task: 'step' }, design, ({ file }) => file('result.step')),
    async importStep(bytes) {
      checkStep(bytes)
      return work({ tool: 'freecad', data: { task: 'read' }, files: { 'input.step': bytes }, seconds: 240 }, async ({ result, file }) => {
        const parts = readStepParts(result)
        const bodies: Uint8Array[] = []
        for (const { index } of parts) bodies.push(await file(`body-${index}.brep`))
        return { source: await steps.add(bytes, bodies), parts, skipped: Number(result['skipped']) || 0 }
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
      cancel('freecad')
      cancel('blender')
    }
  }
}
