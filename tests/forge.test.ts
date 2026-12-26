import { BoxGeometry, CylinderGeometry, Group, Mesh, SphereGeometry, type BufferGeometry } from 'three'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { describe, expect, it } from 'vitest'
import { checkJob, isRobotProgram, parseMachine, parseRecipe, type ForgeJob, type Machine, type RecipeOf } from '../src/shared/forge'
import { ForgeError, readGcode } from '../src/main/forge/gcode'
import { writeLaser, writeLayers, writeMill } from '../src/main/forge/generate'
import { readStl, sectionAt, areaOf } from '../src/main/forge/mesh'
import { runTask } from '../src/main/forge/tasks'

const bytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'))
const read = (text: string, kind: Machine['kind'] = 'printer') => readGcode(bytes(text), kind)
const stops = (text: string, kind: Machine['kind'] = 'printer'): string[] =>
  read(`${text}\nG28\nG1 X1 Y1 Z0.2 F600\nG1 X9 E1\n`, kind).findings.filter(({ level }) => level === 'stop').map((entry) => entry.text)

function stlOf(...parts: [BufferGeometry, number, number, number][]): Uint8Array {
  const group = new Group()
  for (const [geometry, x, y, z] of parts) {
    const mesh = new Mesh(geometry)
    mesh.position.set(x, y, z)
    group.add(mesh)
  }
  group.updateMatrixWorld(true)
  const view = new STLExporter().parse(group, { binary: true }) as DataView<ArrayBuffer>
  return new Uint8Array(view.buffer)
}
const machine = (more: Partial<Machine> = {}): Machine => ({
  id: '00000000-0000-4000-8000-000000000001', name: 'Test', kind: 'printer', link: 'simulated', address: '', user: '',
  size: [200, 200, 200], fullPower: 1000, preset: '', camera: { address: '', allowed: false }, secret: false, ...more
})

describe('reading G-code', () => {
  it('measures where it prints, how long it takes and how much it uses', () => {
    const { facts, path } = read('G21\nG90\nM83\nM104 S210\nM140 S60\nG28\nG1 X10 Y10 Z0.2 F6000\nG1 X110 E5 F6000\nG1 Y60 E2.5\nG1 Z0.4\nG1 X10 E5\n')
    expect(facts.work).toEqual({ min: [10, 10, expect.closeTo(0.2)], max: [110, 60, expect.closeTo(0.4)] })
    expect(facts).toMatchObject({ layers: 2, nozzle: 210, bed: 60, timeFrom: 'distance' })
    expect(facts.filament).toBeCloseTo(0.0125)
    expect(facts.seconds).toBeCloseTo(2.5, 1)
    expect(path.work.reduce((a, b) => a + b, 0)).toBe(3)
    expect(path.read.at(-1)).toBe(1)
  })

  it('follows relative moves, inches, numbered lines and moves without a command', () => {
    const { facts } = read('N1 G20*12\nG90\nM3 S500\nG0 X0 Y0 Z0\nG1 X1 F10\nY1\nG91\nG21\nX-5.4\n', 'cnc')
    expect(facts.work?.max[0]).toBeCloseTo(25.4)
    expect(facts.work?.max[1]).toBeCloseTo(25.4)
    expect(facts.travel?.min[0]).toBe(0)
  })

  it('follows arcs in both directions, given by their middle or their radius', () => {
    const { facts } = read('G90\nM3 S1\nG0 X0 Y0 Z0\nG3 X20 Y0 I10 J0 F100\n', 'cnc')
    expect(facts.work?.min[1]).toBeCloseTo(-10, 1)
    const over = read('G90\nM3 S1\nG0 X0 Y0 Z0\nG2 X20 Y0 R10 F100\n', 'cnc').facts
    expect(over.work?.max[1]).toBeCloseTo(10, 1)
    const circle = read('G90\nM3 S1\nG0 X0 Y0 Z0\nG2 X0 Y0 I10 J0 F600\n', 'cnc').facts
    expect(circle.seconds).toBeCloseTo((2 * Math.PI * 10) / 10, 1)
  })

  it('takes the slicer’s word for the time only', () => {
    expect(read('G1 X1 E1 F600\nG1 X5 E1\n; estimated printing time (normal mode) = 1h 2m 3s\n').facts).toMatchObject({ seconds: 3723, timeFrom: 'slicer' })
  })

  it('doesn’t read text for a display as commands', () => {
    const { facts, findings } = read('M104 S200\nG28\nM117 Go G1 X900 M999\nM486 AGM1\nG1 X1 Y1 Z1 F60\nG1 X2 E1\nM862.3 P "MK4S G1 X999" ; x\n')
    expect(facts.travel?.max[0]).toBe(2)
    expect(findings).toEqual([])
  })

  it.each([
    ['nothing', ''],
    ['no moves', 'hello world\nthis is no G-code\n'],
    ['a binary file', 'GCDE\0\0\0'],
    ['a moved zero point', 'G92 X50\nG1 X10 E1\n'],
    ['an arc on its side', 'G18\nG2 X1 Z1 I1 F100\n'],
    ['an axis without a number', 'G1 X F100\n']
  ])('refuses %s', (_, text) => expect(() => read(text)).toThrow(ForgeError))

  it.each([
    'M211 S0', 'M302 P1', 'M302 S0', 'M999', 'M112', 'M500', 'M502', 'M997', 'M906 X900', 'M564 H0', 'M221 X0 Y0 Z0', 'M98 P"0:/sys/x.g"', 'M32 "other.g"', '$X', '$$',
    'SAVE_CONFIG', 'RUN_SHELL_COMMAND CMD=rm', 'SET_KINEMATIC_POSITION X=0', 'FIRMWARE_RESTART', 'if move.axes[0].homed', '@pause', 'M104 S400', 'M140 S180'
  ])('never lets %s through', (line) => expect(stops(line).length).toBeGreaterThan(0))

  it.each(['M211 S1', 'M302 S170', 'M104 S250', 'M221 S95', 'M117 M999', '; M999', '(M999)'])('has nothing against %s', (line) => expect(stops(line)).toEqual([]))

  it('names commands it doesn’t know, and leaves the judgement to the person', () => {
    expect(read('M104 S200\nPRINT_START BED=60\nG1 X1 E1 F60\nG1 X2 E1\n').findings).toMatchObject([{ level: 'look', text: expect.stringContaining('PRINT_START') as string }])
  })

  it('notices a printer’s file on another machine', () => {
    expect(read('G1 X1 E1 F60\nG1 X2 E1\n', 'laser').findings[0]).toMatchObject({ level: 'stop' })
  })
})

describe('checks against a machine', () => {
  const job = (gcode: string, own = machine(), more: Partial<ForgeJob> = {}): ForgeJob => {
    const { facts, findings } = read(gcode, own.kind)
    return { id: '', name: 'x', machine: own.id, created: '', origin: 'opened', simulationOnly: false, material: '', model: null, settings: '', bytes: 1, sha256: '', facts, findings, ...more }
  }
  const levels = (entry: ForgeJob, own = machine()): string[] => checkJob(entry, own).map(({ level }) => level)
  const box = (x: number, y: number, z = 1): string => `G28\nG1 X5 Y5 Z${z} F600\nG1 X${x} Y${y} E1\n`

  it('fits or it doesn’t', () => {
    expect(levels(job(box(190, 190)))).not.toContain('stop')
    expect(levels(job(box(230, 100)))).toContain('stop')
    expect(levels(job(box(100, 100, 201)))).toContain('stop')
    // Cleaning the nozzle just outside the bed is what many printers do.
    expect(checkJob(job(box(100, -4)), machine()).map(({ text }) => text).join()).toContain('outside')
    expect(levels(job(box(100, -4)))).not.toContain('stop')
  })
  it('keeps every file with its machine, and simulated files in the simulator', () => {
    expect(levels(job(box(9, 9), machine(), { machine: 'other' }))).toContain('stop')
    const real = machine({ link: 'octoprint' })
    expect(levels(job(box(9, 9), real, { simulationOnly: true }), real)).toContain('stop')
    expect(levels(job(box(9, 9), machine(), { simulationOnly: true }))).not.toContain('stop')
  })
  it('knows how far an arm reaches', () => {
    const arm = machine({ kind: 'arm', size: [500, 500, 500] })
    const go = (x: number): string => `G90\nG1 X100 Y200 Z50 F600\nM10\nG1 X${x} Y200\nM11\n`
    expect(levels(job(go(300), arm), arm)).not.toContain('stop')
    expect(levels(job(go(480), arm), arm)).toContain('stop')
  })
})

describe('sections', () => {
  it('finds outlines and holes, whichever way a box is split', () => {
    const solid = readStl(stlOf([new BoxGeometry(40, 20, 10), 0, 0, 0]))
    expect(solid.size).toEqual([40, 20, 10])
    const { loops, open } = sectionAt(solid, 5)
    expect([loops.length, open, loops[0]?.length]).toEqual([1, 0, 4])
    expect(areaOf(loops[0] ?? [])).toBeCloseTo(800)
  })
  it('refuses what isn’t a model', () => {
    expect(() => readStl(new Uint8Array(10))).toThrow('nothing to make')
    const short = stlOf([new BoxGeometry(1, 1, 1), 0, 0, 0]).slice(0, 200)
    expect(() => readStl(short)).toThrow(ForgeError)
    const odd = stlOf([new BoxGeometry(1, 1, 1), 0, 0, 0])
    new DataView(odd.buffer).setFloat32(100, NaN, true)
    expect(() => readStl(odd)).toThrow(ForgeError)
  })
})

describe('laser', () => {
  const recipe: RecipeOf<'laser'> = { make: 'laser', material: 'Plywood', thickness: 3, power: 60, speed: 600, passes: 2, at: 0.5 }
  const laser = machine({ kind: 'laser', size: [300, 200, 50] })

  it('follows the outline with the beam on, and moves with it off', () => {
    const { gcode } = writeLaser(readStl(stlOf([new BoxGeometry(40, 20, 3), 0, 0, 0])), recipe, laser)
    const { facts, findings } = read(gcode, 'laser')
    expect(facts.work).toMatchObject({ min: [130, 90, 0], max: [170, 110, 0] })
    expect(facts.power).toBe(600)
    expect(facts.seconds).toBeGreaterThan((2 * 120) / 10)
    expect(findings).toEqual([])
    expect(gcode.trimEnd().split('\n').slice(-2)).toEqual(['M5', 'G0 X0 Y0'])
  })
  it('cuts what is inside first', () => {
    // Two boxes apart, with a tube between them: its hole comes before its outside.
    const tube = new CylinderGeometry(10, 10, 3, 32, 1, true).rotateX(Math.PI / 2)
    const hole = new CylinderGeometry(5, 5, 3, 32, 1, true).rotateX(Math.PI / 2)
    const index = hole.getIndex()
    if (index) for (let at = 0; at < index.count; at += 3) [index.array[at], index.array[at + 1]] = [index.getX(at + 1), index.getX(at)]
    const solid = readStl(stlOf([tube, 0, 0, 0], [hole, 0, 0, 0]))
    const loops = sectionAt(solid, 1.5).loops.map(areaOf)
    expect(loops.some((area) => area < 0)).toBe(true)
    const { gcode } = writeLaser(solid, { ...recipe, passes: 1 }, laser)
    const starts = [...gcode.matchAll(/G0 X([\d.]+) Y([\d.]+) S0/g)].map(([, x, y]) => Math.hypot(Number(x) - 150, Number(y) - 100))
    expect(starts).toEqual([expect.closeTo(5, 0), expect.closeTo(10, 0)])
  })
  it('keeps names from ending a comment', () => {
    const { gcode } = writeLaser(readStl(stlOf([new BoxGeometry(9, 9, 3), 0, 0, 0])), { ...recipe, material: 'x\nG1 X999' as 'Other' }, laser)
    expect(gcode).not.toMatch(/^G1 X999/m)
  })
})

describe('mill', () => {
  const recipe: RecipeOf<'mill'> = { make: 'mill', material: 'Softwood', tool: 6, tip: 'flat', down: 2, over: 0.4, feed: 900, plunge: 300, spindle: 12_000, leave: 0.5 }
  /** A dome on a plate, whose height is known everywhere. */
  const dome = stlOf([new SphereGeometry(12, 96, 64), 0, 0, 0], [new BoxGeometry(40, 30, 2), 0, 0, 1])
  const heightAt = (x: number, y: number): number => {
    const far = Math.hypot(x, y)
    const plate = Math.abs(x) <= 20 && Math.abs(y) <= 15 ? 14 : 0
    return Math.max(plate, far < 12 ? 12 + Math.sqrt(144 - far ** 2) : 0)
  }

  it.each(['flat', 'ball'] as const)('never touches the model with a %s tool', (tip) => {
    const solid = readStl(dome)
    const { gcode } = writeMill(solid, { ...recipe, tip })
    const { path, facts } = readGcode(bytes(gcode), 'cnc')
    expect(facts.work?.min[2]).toBeCloseTo(-(24 - 0.5), 2)
    let deepest = 0
    let wider = 0
    const [cx, cy] = [20 + 7, 15 + 7]
    for (let at = 1; at < path.work.length; at++) {
      const [a, b] = [path.points.subarray(at * 3 - 3, at * 3), path.points.subarray(at * 3, at * 3 + 3)]
      const steps = Math.min(60, Math.ceil(Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0)) / 0.5) + 1)
      for (let step = 0; step <= steps; step++) {
        const [x, y, z] = [0, 1, 2].map((axis) => (a[axis] ?? 0) + (((b[axis] ?? 0) - (a[axis] ?? 0)) * step) / steps) as [number, number, number]
        for (const [part, turns] of [[0, 1], [0.5, 8], [0.98, 16]] as const) {
          for (let turn = 0; turn < turns; turn++) {
            const [r, angle] = [3 * part, (turn / turns) * 2 * Math.PI]
            const bottom = z + 24 + (tip === 'ball' ? 3 - Math.sqrt(9 - r ** 2) : 0)
            const touch = (far: number): number => heightAt(x + far * Math.cos(angle) - cx, y + far * Math.sin(angle) - cy) - bottom
            deepest = Math.max(deepest, touch(r))
            wider = Math.max(wider, touch(r * 1.2))
          }
        }
      }
    }
    expect(deepest).toBeLessThan(0.03)
    // It does come close: a slightly wider tool would cut into the model.
    expect(wider).toBeGreaterThan(0.2)
  })
  it('goes down in steps no deeper than asked', () => {
    const levels = new Set([...writeMill(readStl(stlOf([new BoxGeometry(30, 20, 10), 0, 0, 0])), recipe).gcode.matchAll(/Z(-[\d.]+)/g)].map(([, z]) => Number(z)))
    expect([...levels].sort((a, b) => b - a)).toEqual([-2, -4, -6, -8, -9.5])
  })
  it('refuses a tool that can’t do the work', () => {
    expect(() => writeMill(readStl(stlOf([new BoxGeometry(2000, 2000, 10), 0, 0, 0])), { ...recipe, tool: 0.5 })).toThrow('too small')
    expect(() => writeMill(readStl(dome), { ...recipe, leave: 20, down: 2 })).not.toThrow()
    expect(() => writeMill(readStl(stlOf([new BoxGeometry(9, 9, 1), 0, 0, 0])), { ...recipe, leave: 2 })).toThrow('floor')
  })
})

describe('simulated layers', () => {
  it('fills the model and says that it isn’t for a real printer', () => {
    const solid = readStl(stlOf([new BoxGeometry(20, 20, 4), 0, 0, 0]))
    const { gcode } = writeLayers(solid, { make: 'layers', material: 'PLA', layer: 0.2, infill: 100 }, machine())
    const { facts, findings } = read(gcode)
    expect(gcode).toContain('Not for a real printer')
    expect(facts).toMatchObject({ layers: 20, nozzle: 210, bed: 60 })
    // A full box needs about its own volume of plastic.
    expect(facts.filament * 1000 * Math.PI * 0.875 ** 2).toBeGreaterThan(1500)
    expect(facts.filament * 1000 * Math.PI * 0.875 ** 2).toBeLessThan(1900)
    expect(findings).toEqual([])
  })
})

describe('what may be asked for', () => {
  it('reads its own files like any other', () => {
    const reply = runTask({ do: 'write', recipe: { make: 'carry', fromX: 300, fromY: 0, toX: 0, toY: 300, lift: 100, speed: 200 }, machine: machine({ kind: 'arm', size: [850, 850, 850] }), stl: stlOf([new BoxGeometry(20, 20, 20), 0, 0, 0]) })
    expect(reply).toMatchObject({ ok: true, value: { model: [20, 20, 20], reading: { facts: { work: { min: [0, 0, 10], max: [300, 300, 120] } } } } })
  })
  it('refuses recipes and machines outside the vocabulary', () => {
    expect(() => parseRecipe({ make: 'gcode', text: 'G1 X0' })).toThrow('"make"')
    expect(() => parseRecipe({ make: 'laser', material: 'PVC', thickness: 3, power: 60, speed: 600, passes: 1, at: 0.5 })).toThrow('material')
    expect(() => parseRecipe({ make: 'slice', quality: 'a', material: 'b', plate: 'Cool Plate', infill: 10, supports: false, post_process: 'sh' })).toThrow('post_process')
    expect(() => parseMachine({ name: 'x', kind: 'arm', link: 'octoprint', width: 100, depth: 100, height: 100 })).toThrow('OctoPrint')
  })
  it.each([['sorting.urp', true], ['parts/box one.urp', true], ['a.urp\nplay', false], ['../a.urp', false], ['a.script', false], ['a.urp; stop', false], ['/a.urp', false]])('robot program %j: %s', (name, fine) =>
    expect(isRobotProgram(name)).toBe(fine)
  )
})
