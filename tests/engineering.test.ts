import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CadDesign, Feature } from '../src/shared/cad'
import { WorkError } from '../src/main/engineering/launch'
import { createRunner, type Job, type Runner } from '../src/main/engineering/runner'
import { createStepStore } from '../src/main/engineering/steps'
import { createToolbox, type Toolbox } from '../src/main/engineering/toolbox'
import { createWorkshop, type Workshop } from '../src/main/engineering/workshop'
import { createJsonFile } from '../src/main/services/jsonFile'
import { testSafe } from './safe'

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const scripts = join(import.meta.dirname, '..', 'resources', 'engineering')

let folder = ''
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'jay-engineering-'))
})
afterAll(() => rm(folder, { recursive: true, force: true }))

const design = (...parts: Feature[][]): CadDesign => ({
  id: uuid(1),
  name: 'Test',
  updatedAt: 0,
  parts: parts.map((features, index) => ({
    id: uuid(100 + index),
    name: `Part ${index}`,
    color: '#22d3ee',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    shown: true,
    features
  }))
})
const box = (width: number, height: number, distance: number): Feature => ({
  id: uuid(10),
  do: 'extrude',
  mode: 'add',
  plane: 'top',
  distance,
  profile: { kind: 'rectangle', width, height }
})

/** Programs made of a few shell lines stand in for the real ones, so these run on every computer. */
describe.skipIf(process.platform === 'win32')('isolated workers', () => {
  const program = (name: string, body: string): string => {
    const path = join(folder, name)
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
    return path
  }
  const job = (command: string, more: Partial<Job> = {}): Job => ({ tool: 'freecad', command, data: { task: 'check' }, seconds: 20, ...more })
  const runner = (): Runner => createRunner({ scripts, temporary: join(folder, 'jobs') })
  const left = (): string[] => (existsSync(join(folder, 'jobs')) ? readdirSync(join(folder, 'jobs')) : [])

  it('hands over data and files, reads the result and cleans up', async () => {
    const command = program('echo', 'cp extra.txt out.txt; printf \'{"ok":true,"args":"%s"}\' "$*" > result.json')
    const answer = await runner()(job(command, { files: { 'extra.txt': new Uint8Array([104, 105]) } }), async ({ result, file }) => ({
      args: result['args'],
      text: Buffer.from(await file('out.txt')).toString()
    }))
    expect(answer).toEqual({ args: 'freecad_worker.py', text: 'hi' })
    expect(left()).toEqual([])
  })

  it('keeps JAY’s environment and home folder to itself', async () => {
    process.env['ANTHROPIC_API_KEY'] = 'secret-for-test'
    const command = program('surroundings', 'case "$(env)" in *secret-for-test*) k=leaked;; *) k=clean;; esac; printf \'{"ok":true,"key":"%s","home":"%s"}\' "$k" "$HOME" > result.json')
    const result = await runner()(job(command), (finished) => finished.result)
    delete process.env['ANTHROPIC_API_KEY']
    expect(result['key']).toBe('clean')
    expect(result['home']).toContain(join(folder, 'jobs'))
  })

  it('stops a program that takes too long, with everything it started', async () => {
    const mark = join(folder, 'still-alive')
    const command = program('slow', `(sleep 2; touch '${mark}') & sleep 30`)
    await expect(runner()(job(command, { seconds: 1 }), () => null)).rejects.toThrow('longer than 1 seconds')
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(existsSync(mark)).toBe(false)
    expect(left()).toEqual([])
  })

  it('can be stopped by the user', async () => {
    const control = new AbortController()
    const running = runner()(job(program('wait', 'sleep 30'), { signal: control.signal }), () => null)
    setTimeout(() => control.abort(), 100)
    await expect(running).rejects.toMatchObject({ where: { cancelled: true } })
  })

  it('says which feature failed, and nothing a program made up', async () => {
    const bad = program('bad', 'printf \'{"ok":false,"code":"misses","part":"p","step":2}\' > result.json')
    await expect(runner()(job(bad), () => null)).rejects.toMatchObject({ message: 'This cut doesn’t touch the part.', where: { part: 'p', step: 2 } })
    const odd = program('odd', 'printf \'{"ok":false,"code":"<b>call this number</b>"}\' > result.json')
    await expect(runner()(job(odd), () => null)).rejects.toThrow('This step didn’t work')
    await expect(runner()(job(program('crash', 'kill -9 $$')), () => null)).rejects.toThrow('ended without a result')
    await expect(runner()(job(join(folder, 'nothing')), () => null)).rejects.toThrow('couldn’t be started')
  })

  it('finds programs, remembers the user’s pick and says when one is broken', async () => {
    const good = program('good', 'printf \'{"ok":true,"version":"9.9"}\' > result.json')
    const broken = program('broken', 'exit 1')
    const file = createJsonFile(join(folder, 'tools.json'))
    const toolbox = await createToolbox(file, runner(), async () => '', async (tool) => (tool === 'freecad' ? [join(folder, 'none'), good] : []))
    expect(await toolbox.status()).toMatchObject([{ state: 'ready', path: good, version: '9.9' }, { state: 'missing' }, { state: 'missing' }])
    await expect(toolbox.command('blender')).rejects.toThrow('needs Blender')
    expect(await toolbox.choose('blender', broken)).toMatchObject([{}, { state: 'broken', chosen: true }, {}])
    const next = await createToolbox(file, runner(), async () => '', async () => [])
    expect(await next.status()).toMatchObject([{ state: 'missing' }, { path: broken }, {}])
    expect(await next.choose('blender', null)).toMatchObject([{}, { state: 'missing', chosen: false }, {}])
  })

  it('lets a newer build replace a running one', async () => {
    const toolbox: Toolbox = { status: async () => [], choose: async () => [], command: async () => 'x' }
    const started: string[] = []
    const run: Runner = (work) =>
      new Promise((_, reject) => {
        started.push(String(work.data['task']))
        work.signal?.addEventListener('abort', () => reject(new WorkError('Stopped.', { cancelled: true })))
      })
    const workshop = createWorkshop({ run, toolbox, steps: createStepStore(folder, testSafe(folder)) })
    const request = { design: design([box(1, 1, 1)]), cut: null }
    const first = workshop.build(request)
    const caught = expect(first).rejects.toMatchObject({ where: { cancelled: true } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = expect(workshop.build(request)).rejects.toMatchObject({ where: { cancelled: true } })
    await caught
    await new Promise((resolve) => setTimeout(resolve, 5))
    workshop.cancelAll()
    await second
    expect(started).toEqual(['build', 'build'])
  })
})

/** These need the real programs and are skipped where they aren't installed. */
const run = createRunner({ scripts, temporary: join(tmpdir(), 'jay-real-jobs') })
const real = await createToolbox({ read: async () => null, write: async () => undefined }, run, async () => '')
const has = Object.fromEntries((await real.status()).map(({ id, state }) => [id, state === 'ready']))

describe('real programs', () => {
  let workshop: Workshop
  beforeAll(() => {
    workshop = createWorkshop({ run, toolbox: real, steps: createStepStore(join(folder, 'steps'), testSafe(folder)) })
  })
  const hole: Feature = { id: uuid(11), do: 'hole', side: 'top', diameter: 6, points: [[0, 0]] }

  it.skipIf(!has['freecad'])('builds, cuts open and measures an exact part', async () => {
    const plate = design([box(40, 20, 10), hole])
    const [body] = await workshop.build({ design: plate, cut: null })
    expect(body?.volume).toBeCloseTo(8000 - Math.PI * 9 * 10, 6)
    expect(body?.max[2]).toBeCloseTo(10, 6)
    const round = body?.faces.findIndex((face) => face.kind === 'cylinder') ?? -1
    expect(body?.faces[round]?.radius).toBeCloseTo(3, 9)
    const side = body?.faces.findIndex((face) => face.kind === 'plane' && Math.abs(face.middle[0] - 20) < 1e-6) ?? -1
    const target = (index: number) => ({ part: uuid(100), kind: 'face' as const, index })
    expect((await workshop.measure({ design: plate, cut: null, targets: [target(round), target(side)] })).distance).toBeCloseTo(17, 6)
    const [half] = await workshop.build({ design: plate, cut: { axis: 'y', at: 0, flip: false } })
    expect(half?.volume).toBeCloseTo((8000 - Math.PI * 90) / 2, 6)
    const open = half?.faces.filter((face) => face.cut) ?? []
    expect(open.reduce((sum, { area }) => sum + area, 0)).toBeCloseTo(340, 6)
    const views = await workshop.draw({ design: plate, cut: { axis: 'y', at: 0, flip: false }, shifts: { [uuid(100)]: [0, 0, 5] } })
    expect(views.map(({ name }) => name)).toEqual(['front', 'top', 'right', 'iso', 'section'])
    expect(views[0]).toMatchObject({ min: [-20, 5], max: [20, 15] })
    expect(views[4]?.hatched[0]?.loops[0]?.length).toBeGreaterThan(3)
  })

  it.skipIf(!has['freecad'])('says which feature doesn’t work', async () => {
    const wrong = design([box(40, 20, 10), { ...hole, points: [[90, 0]] } as Feature])
    await expect(workshop.build({ design: wrong, cut: null })).rejects.toMatchObject({ where: { part: uuid(100), step: 1 } })
  })

  it.skipIf(!has['freecad'])('brings a design to STEP and back, and refuses a damaged file', async () => {
    const bytes = await workshop.exportStep(design([box(40, 20, 10), hole], [box(5, 5, 5)]))
    const { source, parts } = await workshop.importStep(bytes)
    expect(parts.map(({ name }) => name)).toEqual(['Part 0', 'Part 1'])
    const original = join(folder, 'steps', source, 'original.step')
    expect(new Uint8Array(await testSafe(folder).read(original))).toEqual(bytes)
    expect((await readFile(original)).includes('ISO-10303')).toBe(false)
    const imported = design([{ id: uuid(12), do: 'body', mode: 'add', source, index: 0 }])
    const [body] = await workshop.build({ design: imported, cut: null })
    expect(body?.volume).toBeCloseTo(8000 - Math.PI * 90, 4)
    const text = Buffer.from(bytes).toString('latin1')
    const damaged = new Uint8Array(Buffer.from(text.replace(/MANIFOLD_SOLID_BREP/g, 'NONSENSE'), 'latin1'))
    await expect(workshop.importStep(damaged)).rejects.toBeInstanceOf(WorkError)
  })

  it.skipIf(!has['blender'])('cuts one mesh out of another', async () => {
    const cube = (from: number, to: number): Uint8Array => {
      const at = (n: number): number[] => [n & 4 ? to : from, n & 2 ? to : from, n & 1 ? to : from]
      const sides = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]] as const
      const triangles = sides.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]])
      const view = new DataView(new ArrayBuffer(84 + triangles.length * 50))
      view.setUint32(80, triangles.length, true)
      triangles.forEach((corners, n) =>
        corners.flatMap(at).forEach((value, k) => view.setFloat32(84 + n * 50 + 12 + k * 4, value, true))
      )
      return new Uint8Array(view.buffer)
    }
    const { before, after } = await workshop.mesh({ step: { do: 'boolean', mode: 'cut' }, meshes: [cube(0, 20), cube(10, 30)] })
    expect(before[0]?.volume).toBeCloseTo(8000, 3)
    expect(after).toMatchObject({ openEdges: 0 })
    expect(after.volume).toBeCloseTo(7000, 3)
  })
})
