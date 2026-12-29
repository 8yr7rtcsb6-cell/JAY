import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CadBody, CadDesign } from '../src/shared/cad'
import { createCadEngine } from '../src/main/cad/client'
import { Refused } from '../src/main/cad/solid'
import { createEngine, type CadReply, type CadTask, type PackedBodies } from '../src/main/cad/tasks'
import { WorkError } from '../src/main/engineering/launch'
import { createStepStore, type StepStore } from '../src/main/engineering/steps'
import { createWorkshop, type Workshop } from '../src/main/engineering/workshop'
import { box, design, hole, step, uuid } from './cadParts'
import { testSafe } from './safe'

interface Request {
  id: number
  task: CadTask
  bodies: PackedBodies
}
/** The engine as in its thread, but here. `slow` answers only when it was told to stop, or never. */
function thread(asked: Request[], slow?: 'stoppable' | 'stuck') {
  return ({ workerData }: { workerData: unknown }): Worker => {
    const engine = createEngine()
    const flag = new Int32Array((workerData as { stopped: SharedArrayBuffer }).stopped)
    const events = new EventEmitter()
    let watching: NodeJS.Timeout | undefined
    const reply = (id: number, value: CadReply): boolean => events.emit('message', { id, reply: value })
    const worker = {
      on: events.on.bind(events),
      unref: () => undefined,
      terminate: vi.fn(async () => clearInterval(watching)),
      postMessage: (request: Request) => {
        const { id, task, bodies } = structuredClone(request)
        asked.push(request)
        if (slow === 'stuck') return
        if (slow) {
          watching = setInterval(() => {
            if (Atomics.load(flag, 0) !== id) return
            clearInterval(watching)
            reply(id, { ok: false, code: 'cancelled' })
          }, 2)
          return
        }
        setTimeout(() => reply(id, engine.run(task, bodies, () => {
          if (Atomics.load(flag, 0) === id) throw new Refused('cancelled')
        })))
      }
    }
    return worker as unknown as Worker
  }
}

let folder = ''
let steps: StepStore
let asked: Request[]
let workshop: Workshop
const make = (slow?: 'stoppable' | 'stuck'): Workshop => {
  asked = []
  return createWorkshop({
    run: () => Promise.reject(new Error('Not asked for here')),
    toolbox: { status: async () => [], choose: async () => [], command: async () => '' },
    steps,
    createEngine: () => createCadEngine(thread(asked, slow))
  })
}
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'jay-cad-'))
  steps = createStepStore(join(folder, 'steps'), testSafe(folder))
  workshop = make()
})
afterAll(() => rm(folder, { recursive: true, force: true }))

const built = async (from: CadDesign): Promise<CadBody> => {
  const [body] = await workshop.build({ design: from, cut: null })
  if (!body) throw new Error('Nothing was built')
  return body
}
const PLATE = 8000 - Math.PI * 90

describe('building, measuring and drawing', () => {
  const plate = design([box(40, 20, 10), hole])
  const target = (index: number) => ({ part: uuid(100), kind: 'face' as const, index })

  it('gives exact sizes', async () => {
    const body = await built(plate)
    expect(body.volume).toBeCloseTo(PLATE, 6)
    expect(body.area).toBeCloseTo(2 * (800 + 400 + 200) - 2 * Math.PI * 9 + 60 * Math.PI, 6)
    expect(body.max).toEqual([20, 10, 10])
    expect(body.solids).toBe(1)
    expect(body.edges).toHaveLength(14)
    const round = body.faces.findIndex((face) => face.kind === 'cylinder')
    expect(body.faces[round]?.radius).toBeCloseTo(3, 9)
    const side = body.faces.findIndex((face) => face.kind === 'plane' && Math.abs(face.middle[0] - 20) < 1e-6)
    const measured = await workshop.measure({ design: plate, cut: null, targets: [target(round), target(side)] })
    expect(measured.distance).toBeCloseTo(17, 6)
    await expect(workshop.measure({ design: plate, cut: null, targets: [target(99), target(side)] })).rejects.toThrow('Pick again')
  })

  it('turns the light with the true surface', async () => {
    const { points, normals, corners, faces } = await built(plate)
    let at = 0
    for (const { kind, corners: count } of faces) {
      for (const corner of corners.slice(at, (at += count))) {
        const [x = 0, y = 0, z = 0] = normals.slice(corner * 3, corner * 3 + 3)
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5)
        // The wall of a hole faces its middle.
        if (kind === 'cylinder') expect((points[corner * 3] ?? 0) * x + (points[corner * 3 + 1] ?? 0) * y).toBeCloseTo(-3, 5)
      }
    }
  })

  it('cuts open and draws', async () => {
    const cut = { axis: 'y', at: 0, flip: false } as const
    const [half] = await workshop.build({ design: plate, cut })
    expect(half?.volume).toBeCloseTo(PLATE / 2, 6)
    expect(half?.faces.filter((face) => face.cut).reduce((sum, { area }) => sum + area, 0)).toBeCloseTo(340, 6)
    const views = await workshop.draw({ design: plate, cut, shifts: { [uuid(100)]: [0, 0, 5] } })
    expect(views.map(({ name }) => name)).toEqual(['front', 'top', 'right', 'iso', 'section'])
    expect(views[0]).toMatchObject({ min: [-20, 5], max: [20, 15] })
    // From the front the hole is behind the wall, from the top it is a circle.
    expect(views[0]?.hidden.length).toBeGreaterThan(0)
    expect(views[1]?.circles[0]).toEqual({ at: [expect.closeTo(0, 6), expect.closeTo(0, 6)], radius: expect.closeTo(3, 6) })
    expect(views[4]?.hatched[0]?.loops[0]?.length).toBeGreaterThan(3)
    await expect(workshop.build({ design: plate, cut: { ...cut, at: 50 } })).rejects.toThrow('section doesn’t go through')
  })

  it('finds parts that run into each other', async () => {
    const two = design([box(10, 10, 10)], [box(10, 10, 10)], [box(10, 10, 10)])
    const placed = { ...two, parts: two.parts.map((part, i) => ({ ...part, position: [[0, 0, 0], [8, 0, 0], [0, 0, 10]][i] as [number, number, number] })) }
    expect(await workshop.clashes(placed)).toEqual([{ parts: [uuid(100), uuid(101)], volume: expect.closeTo(200, 6) }])
  })

  it('says which feature doesn’t work', async () => {
    const wrong = design([box(40, 20, 10), step({ do: 'hole', side: 'top', diameter: 6, points: [[90, 0]] })])
    await expect(workshop.build({ design: wrong, cut: null })).rejects.toMatchObject({ message: expect.stringContaining('next to the part'), where: { part: uuid(100), step: 1 } })
    await expect(workshop.build({ design: design([]), cut: null })).rejects.toThrow('nothing to show')
    const circle = design([box(5, 5, 5), step({ do: 'combine', mode: 'add', part: uuid(101) })], [step({ do: 'combine', mode: 'add', part: uuid(100) })])
    await expect(workshop.build({ design: circle, cut: null })).rejects.toThrow('in a circle')
  })
})

describe('STEP files', () => {
  it('brings a design there and back, and refuses a damaged file', async () => {
    const from = design([box(40, 20, 10), hole], [box(5, 5, 5)])
    from.parts[1] = { ...(from.parts[1] as CadDesign['parts'][number]), name: 'Größe 5 ✓' }
    const bytes = await workshop.exportStep(from)
    const { source, parts, skipped } = await workshop.importStep(bytes)
    expect(parts.map(({ name }) => name)).toEqual(['Part 0', 'Größe 5 ✓'])
    expect(skipped).toBe(0)
    const original = join(folder, 'steps', source, 'original.step')
    expect(new Uint8Array(await testSafe(folder).read(original))).toEqual(bytes)
    expect((await readFile(original)).includes('ISO-10303')).toBe(false)
    expect((await built(design([step({ do: 'body', mode: 'add', source, index: 0 })]))).volume).toBeCloseTo(PLATE, 6)
    // The second time the engine has it already.
    await built(design([step({ do: 'body', mode: 'add', source, index: 0 }), box(1, 1, 30)]))
    expect(asked.at(-1)?.bodies).toEqual([])
    const text = Buffer.from(bytes).toString('latin1')
    for (const bad of [text.replaceAll('MANIFOLD_SOLID_BREP', 'NONSENSE'), text.replace(/CARTESIAN_POINT\('',\([^)]*\)\)/g, "CARTESIAN_POINT('',())")]) {
      await expect(workshop.importStep(new Uint8Array(Buffer.from(bad, 'latin1')))).rejects.toBeInstanceOf(WorkError)
    }
  })

  it('follows an assembly whose parts are turned, moved and used twice', async () => {
    const file = await readFile(join(import.meta.dirname, 'fixtures', 'assembly.step'))
    const { parts, source } = await workshop.importStep(new Uint8Array(file))
    // Where the program that wrote it says they are.
    expect(parts).toEqual([
      { name: 'Plate é', index: 0, position: [102, 50, 10].map((n) => expect.closeTo(n, 9)), rotation: [135.69185621990, 16.27880841423, 111.68827883203].map((n) => expect.closeTo(n, 8)) },
      { name: 'Pin', index: 1, position: [107, 56, -5].map((n) => expect.closeTo(n, 9)), rotation: [-171.93010518988, 41.56076257018, 149.21026697122].map((n) => expect.closeTo(n, 8)) },
      { name: 'Pin', index: 2, position: [0, -60, 0].map((n) => expect.closeTo(n, 9)), rotation: [180, 0, 0].map((n) => expect.closeTo(n, 8)) }
    ])
    const pin = await built(design([step({ do: 'body', mode: 'add', source, index: 1 })]))
    expect(pin.volume).toBeCloseTo(180 * Math.PI, 5)
  })

  it('reads bodies from before JAY had its own engine again from the original', async () => {
    const bytes = await workshop.exportStep(design([box(40, 20, 10), hole]))
    const before = await steps.add(bytes, [Buffer.from('DBRep_DrawableShape')])
    expect((await built(design([step({ do: 'body', mode: 'add', source: before, index: 0 })]))).volume).toBeCloseTo(PLATE, 6)
    expect(Buffer.from(await steps.body(before, 0)).toString()).toContain('JAY BODY')
    const other = await steps.add(bytes, [Buffer.from('DBRep_DrawableShape'), Buffer.from('DBRep_DrawableShape')])
    await expect(workshop.build({ design: design([step({ do: 'body', mode: 'add', source: other, index: 1 })]), cut: null })).rejects.toThrow('Import the file again')
  })

  it('refuses a body that makes no sense', async () => {
    const bytes = await workshop.exportStep(design([box(1, 1, 1)]))
    const good = Buffer.from(await steps.body((await workshop.importStep(bytes)).source, 0)).toString()
    for (const bad of [good.slice(0, 200), good.replace('[0,1,', '[0,99,'), good.replace('"plane"', '"spiral"'), good.replace(/"points":\[[^,]*/, '"points":["1"')]) {
      expect(bad).not.toBe(good)
      const source = await steps.add(bytes, [Buffer.from(bad)])
      await expect(workshop.build({ design: design([step({ do: 'body', mode: 'add', source, index: 0 })]), cut: null })).rejects.toThrow('can’t be read any more')
    }
  })
})

describe('the thread', () => {
  const request = { design: design([box(1, 1, 1)]), cut: null }
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

  it('lets a newer build replace a running one', async () => {
    const slow = make('stoppable')
    const first = expect(slow.build(request)).rejects.toMatchObject({ where: { cancelled: true } })
    await wait(10)
    const second = expect(slow.build(request)).rejects.toMatchObject({ where: { cancelled: true } })
    await first
    await wait(10)
    slow.cancelAll()
    await second
    expect(asked).toHaveLength(2)
  })

  it('ends a task that doesn’t listen, and starts afresh for the next one', async () => {
    const list: Request[] = []
    let started = 0
    const engine = createCadEngine((options) => thread(list, started++ === 0 ? 'stuck' : undefined)(options))
    const control = new AbortController()
    const task: CadTask = { do: 'build', parts: request.design.parts, cut: null }
    const none = (): Promise<Uint8Array> => Promise.reject(new Error('No bodies here'))
    const stuck = expect(engine.run(task, [], none, control.signal)).rejects.toMatchObject({ where: { cancelled: true } })
    await wait(10)
    control.abort()
    await stuck
    expect((await engine.run(task, [], none, new AbortController().signal)).files).toHaveLength(1)
    expect(started).toBe(2)
    engine.close()
  })

  it('ends when nobody needed it for a while', async () => {
    let worker: Worker | undefined
    const engine = createCadEngine((options) => (worker = thread([])(options)), 20)
    await engine.run({ do: 'build', parts: request.design.parts, cut: null }, [], () => Promise.reject(new Error('No')), new AbortController().signal)
    expect(worker?.terminate).not.toHaveBeenCalled()
    await wait(60)
    expect(worker?.terminate).toHaveBeenCalled()
  })
})
