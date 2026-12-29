import { describe, expect, it } from 'vitest'
import { DEFAULT_BODY, DEFAULT_PHYSICS, EDUCATIONAL, restorePhysics, type BodySetup, type Link, type Physics } from '@shared/physics'
import { DEFAULT_MATERIAL, type SceneObject, type ShapeKind, type Vec3 } from '@shared/scene'
import { compare, simulateAll } from '@/lib/physics/engine'
import { placeAt } from '@/lib/physics/path'
import { planFor, printOf } from '@/lib/physics/plan'
import { MEASURES, emptyRecording, extend, measure, tableOf, type Recording } from '@/lib/physics/recording'
import { VALUES } from '@/lib/physics/types'

/** Compared with what a physics book says. Sizes are in mm, so Earth pulls with 9810 mm/s². */
const G = 9810

const thing = (id: string, kind: ShapeKind, position: Vec3, extra: Partial<SceneObject> = {}): SceneObject => ({
  id,
  name: id,
  kind,
  position,
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  ...DEFAULT_MATERIAL,
  color: '#ffffff',
  parentId: null,
  brightness: 1,
  ...extra
})
const body = (extra: Partial<BodySetup>): BodySetup => ({ ...DEFAULT_BODY, ...extra })
const link = (extra: Partial<Link> & Pick<Link, 'id' | 'kind' | 'b'>): Link => ({
  a: null,
  at: [0, 0, 0],
  axis: [0, 0, 1],
  from: null,
  limits: null,
  motor: null,
  spring: { length: 0, stiffness: 0.01, damping: 0 },
  ratio: -1,
  ...extra
})
const setup = (settings: Partial<Physics['settings']>, rest: Partial<Omit<Physics, 'settings'>> = {}): Physics => ({
  ...DEFAULT_PHYSICS,
  ...rest,
  settings: { ...DEFAULT_PHYSICS.settings, detail: 'fine', ...settings }
})

async function run(objects: SceneObject[], physics: Physics): Promise<{ recording: Recording; at: (id: string, seconds: number) => { position: Vec3; velocity: Vec3; spin: Vec3 }; problem: string | null }> {
  const { plan } = planFor(objects, physics)
  const { frames, count, impacts, summary } = await simulateAll(plan)
  const recording: Recording = { plan, frames, count, impacts, summary }
  return {
    recording,
    problem: summary.problem,
    at: (id, seconds) => {
      const start = (Math.round(seconds * 60) * plan.bodies.length + plan.bodies.findIndex((entry) => entry.id === id)) * VALUES
      const read = (from: number): Vec3 => [frames[start + from] ?? NaN, frames[start + from + 1] ?? NaN, frames[start + from + 2] ?? NaN]
      return { position: read(0), velocity: read(7), spin: read(10) }
    }
  }
}
/** Within so many percent. */
const near = (value: number, book: number, percent: number): void => expect(Math.abs(value - book)).toBeLessThan((Math.abs(book) * percent) / 100)

describe('falling and colliding', () => {
  it('falls like the book says', async () => {
    const { at } = await run([thing('ball', 'sphere', [0, 5000, 0])], setup({ seconds: 1 }))
    near(5000 - at('ball', 0.5).position[1], (G * 0.25) / 2, 1)
    near(-at('ball', 0.5).velocity[1], G / 2, 0.1)
  })

  it('bounces back to the square of its bounce', async () => {
    const { recording } = await run([thing('ball', 'sphere', [0, 512, 0])], setup({ seconds: 1 }, { bodies: { ball: body({ bounce: 0.8 }) } }))
    const heights = Array.from({ length: recording.count }, (_, frame) => measure(recording, 0, frame, 'height') - 12)
    near(Math.max(...heights.slice(25)), 500 * 0.64, 2)
    near(recording.impacts[0]?.speed ?? 0, Math.sqrt(2 * G * 500), 1)
    expect(recording.impacts[0]).toMatchObject({ a: -1, b: 0 })
  })

  it('hands over all speed between equal balls', async () => {
    const elastic = body({ bounce: 1, friction: 0 })
    const { at } = await run([thing('a', 'sphere', [0, 0, 0]), thing('b', 'sphere', [60, 0, 0])], setup({ gravity: 0, ground: false, seconds: 1 }, { bodies: { a: { ...elastic, velocity: [300, 0, 0] }, b: elastic } }))
    expect(at('a', 1).velocity[0]).toBeCloseTo(0, 0)
    near(at('b', 1).velocity[0], 300, 1)
  })

  it('slides down a ramp only when it is steep enough', async () => {
    const slope = Math.PI / 6
    const up: Vec3 = [Math.sin(slope), Math.cos(slope), 0]
    const ramp = thing('ramp', 'box', [0, 0, 0], { scale: [100, 1, 5], rotation: [0, 0, -slope] })
    const box = thing('box', 'box', [up[0] * 20, up[1] * 20, 0], { rotation: [0, 0, -slope] })
    const withFriction = (friction: number): Physics => setup({ ground: false, seconds: 1 }, { bodies: { ramp: body({ motion: 'still', friction }), box: body({ friction }) } })
    const slides = await run([ramp, box], withFriction(0.3))
    const way = Math.hypot(...slides.at('box', 0.5).position.map((value, axis) => value - (box.position[axis] ?? 0)))
    near(way, (G * (Math.sin(slope) - 0.3 * Math.cos(slope)) * 0.25) / 2, 2)
    // tan(30°) is 0.577
    const sticks = await run([ramp, box], withFriction(0.65))
    expect(Math.hypot(...sticks.at('box', 1).position.map((value, axis) => value - (box.position[axis] ?? 0)))).toBeLessThan(1)
  })

  it('reaches the speed at which air holds it', async () => {
    // A light ball of 24 mm and 1 g.
    const { at } = await run([thing('ball', 'sphere', [0, 90_000, 0])], setup({ seconds: 6, air: true, ground: false }, { bodies: { ball: body({ mass: 1 }) } }))
    const area = Math.PI * 12 ** 2
    near(-at('ball', 6).velocity[1], Math.sqrt((2 * G) / (1.2e-6 * 0.47 * area)), 2)
  })

  it('keeps holes open, so a pin falls through a tube', async () => {
    const tube = thing('tube', 'tube', [0, 100, 0])
    const pin = thing('pin', 'cylinder', [0, 150, 0], { scale: [0.6, 1, 0.6] })
    const { at } = await run([tube, pin], setup({ seconds: 1, ground: false }, { bodies: { tube: body({ motion: 'still' }) } }))
    expect(at('pin', 1).position[1]).toBeLessThan(0)
  })
})

describe('links', () => {
  it('swings with the period of the book', async () => {
    const start = 0.087
    const ball = thing('ball', 'sphere', [200 * Math.sin(start), 500 - 200 * Math.cos(start), 0])
    const hinge = link({ id: 'h', kind: 'hinge', b: 'ball', at: [-ball.position[0], 500 - ball.position[1], 0] })
    const { recording } = await run([ball], setup({ seconds: 5, ground: false }, { links: [hinge] }))
    const crossings: number[] = []
    for (let frame = 1; frame < recording.count; frame++) {
      const [was, now] = [recording.frames[(frame - 1) * VALUES] ?? 0, recording.frames[frame * VALUES] ?? 0]
      if (was > 0 && now <= 0) crossings.push((frame - 1 + was / (was - now)) / 60)
    }
    const period = ((crossings.at(-1) ?? 0) - (crossings[0] ?? 0)) / (crossings.length - 1)
    near(period, 2 * Math.PI * Math.sqrt((200 ** 2 + 0.4 * 12 ** 2) / 200 / G), 0.5)
  })

  it('bobs on a spring with the frequency of the book', async () => {
    // 100 g on 0.05 N/mm, which is 50 N/m.
    const weight = thing('weight', 'box', [0, 300, 0])
    const spring = link({ id: 's', kind: 'spring', b: 'weight', from: [0, 500, 0], spring: { length: 200, stiffness: 0.05, damping: 0 } })
    const { recording } = await run([weight], setup({ seconds: 3, ground: false }, { bodies: { weight: body({ mass: 100 }) }, links: [spring] }))
    const heights = Array.from({ length: recording.count }, (_, frame) => measure(recording, 0, frame, 'height'))
    const sag = (0.1 * 9.81) / 0.05
    near(300 - Math.min(...heights), 2 * sag, 3)
    const tops = heights.flatMap((height, frame) => (frame > 5 && height > (heights[frame - 1] ?? 0) && height >= (heights[frame + 1] ?? Infinity) ? [frame / 60] : []))
    near(((tops.at(-1) ?? 0) - (tops[0] ?? 0)) / (tops.length - 1), 2 * Math.PI * Math.sqrt(0.1 / 50), 2)
  })

  it('turns gears by their ratio and holds that over time', async () => {
    const wheel = (id: string, x: number): SceneObject => thing(id, 'cylinder', [x, 100, 0], { rotation: [Math.PI / 2, 0, 0] })
    const hinge = (b: string, motor: Link['motor']): Link => link({ id: `h${b}`, kind: 'hinge', b, axis: [0, 1, 0], motor })
    const physics = setup({ seconds: 5, gravity: 0, ground: false, detail: 'normal' }, { links: [hinge('a', { speed: 60, force: 100 }), hinge('b', null), link({ id: 'g', kind: 'gear', a: 'a', b: 'b', ratio: -0.5 })] })
    const { at } = await run([wheel('a', 0), wheel('b', 30)], physics)
    near(at('a', 4).spin[2], 2 * Math.PI, 3)
    near(at('b', 4).spin[2] / at('a', 4).spin[2], -0.5, 1)
  })

  it('moves a slider like a crank does', async () => {
    const [crank, rod] = [40, 120]
    const objects = [
      thing('crank', 'box', [crank / 2, 300, 0], { scale: [2, 0.4, 0.4] }),
      thing('rod', 'box', [crank + rod / 2, 300, 0], { scale: [6, 0.4, 0.4] }),
      thing('piston', 'box', [crank + rod, 300, 0], { scale: [1, 1, 1] })
    ]
    const links = [
      link({ id: '1', kind: 'hinge', b: 'crank', at: [-10, 0, 0], motor: { speed: 60, force: 1000 } }),
      link({ id: '2', kind: 'hinge', a: 'crank', b: 'rod', at: [-10, 0, 0] }),
      link({ id: '3', kind: 'hinge', a: 'rod', b: 'piston' }),
      link({ id: '4', kind: 'slider', b: 'piston', axis: [1, 0, 0] })
    ]
    const { recording, at } = await run(objects, setup({ seconds: 3, ground: false }, { links }))
    const places = Array.from({ length: recording.count }, (_, frame) => recording.frames[(frame * 3 + 2) * VALUES] ?? 0)
    near(Math.max(...places) - Math.min(...places), 2 * crank, 1)
    const { position } = at('crank', 1.7)
    const angle = Math.atan2(position[1] - 300, position[0])
    near(at('piston', 1.7).position[0], crank * Math.cos(angle) + Math.sqrt(rod ** 2 - (crank * Math.sin(angle)) ** 2), 0.5)
  })

  it('stops a hinge at its limits, and a motor at its strength', async () => {
    const arm = thing('arm', 'box', [40, 300, 0], { scale: [4, 0.5, 0.5] })
    const hinge = link({ id: 'h', kind: 'hinge', b: 'arm', at: [-10, 0, 0], limits: [-45, 45] })
    const { at } = await run([arm], setup({ seconds: 3, ground: false }, { links: [hinge] }))
    const { position } = at('arm', 3)
    expect((Math.atan2(position[1] - 300, position[0]) * 180) / Math.PI).toBeCloseTo(-45, 0)
    // 9.92 g at 40 mm needs 3.9 N·mm to hold.
    const lifted = async (force: number): Promise<number> => (await run([arm], setup({ seconds: 1, ground: false }, { links: [{ ...hinge, limits: null, motor: { speed: 10, force } }] }))).at('arm', 0.5).position[1]
    expect(await lifted(10)).toBeGreaterThan(300)
    expect(await lifted(1)).toBeLessThan(300)
  })
})

describe('the timeline', () => {
  it('pushes, lets go and takes links apart at the right time', async () => {
    const objects = [thing('cube', 'box', [0, 0, 200]), thing('held', 'box', [200, 0, 0]), thing('hung', 'box', [400, 0, 0])]
    const physics = setup(
      { seconds: 2, ground: false },
      {
        bodies: { cube: body({ motion: 'free', mass: 100 }), held: body({ motion: 'still' }) },
        links: [link({ id: 'l', kind: 'fixed', b: 'hung' }), link({ id: 'c', kind: 'slider', b: 'cube', axis: [1, 0, 0] })],
        events: [
          { id: '1', at: 0.5, do: 'push', what: 'cube', force: [1, 0, 0], lasts: 0.5 },
          { id: '2', at: 1, do: 'release', what: 'held' },
          { id: '3', at: 1, do: 'release', what: 'l' }
        ]
      }
    )
    const { at } = await run(objects, physics)
    expect(at('cube', 0.45).velocity[0]).toBeCloseTo(0, 1)
    // 1 N on 100 g for half a second is 5 m/s.
    near(at('cube', 1.5).velocity[0], 5000, 1)
    for (const id of ['held', 'hung']) {
      expect(at(id, 0.95).position[1]).toBeCloseTo(0, 1)
      near(-at(id, 1.5).position[1], (G * 0.25) / 2, 2)
    }
  })

  it('follows a path and carries things along', async () => {
    const path = [{ at: 1, move: [0, 100, 0] as Vec3, turn: [0, 90, 0] as Vec3 }]
    const { at } = await run([thing('lift', 'box', [0, 10, 0], { scale: [5, 1, 5] }), thing('load', 'box', [0, 30, 0])], setup({ seconds: 2 }, { bodies: { lift: body({ motion: 'path', path }) } }))
    expect(at('lift', 0.5).position[1]).toBeCloseTo(60, 0)
    expect(at('lift', 2).position[1]).toBeCloseTo(110, 1)
    expect(at('load', 2).position[1]).toBeCloseTo(130, 0)
    expect(placeAt(path, 5)).toEqual({ move: [0, 100, 0], turn: [0, 90, 0] })
    expect(placeAt([], 1).move).toEqual([0, 0, 0])
  })
})

describe('the set-up', () => {
  const group = (id: string): SceneObject => ({ ...thing(id, 'box', [0, 100, 0]), kind: 'group' })

  it('treats a group as one piece until its parts may move', () => {
    const objects = [group('g'), thing('a', 'box', [0, 0, 0], { parentId: 'g' }), thing('b', 'box', [50, 0, 0], { parentId: 'g' })]
    const one = planFor(objects, DEFAULT_PHYSICS).plan.bodies
    expect(one.map(({ id, parts }) => [id, parts.length])).toEqual([['g', 2]])
    const two = planFor(objects, { ...DEFAULT_PHYSICS, loose: ['g'] }).plan.bodies
    expect(two.map(({ id }) => id)).toEqual(['a', 'b'])
    expect(two[0]?.position).toEqual([0, 100, 0])
  })

  it('weighs objects by size and material', () => {
    // A steel cube of 20 mm is 62.8 g.
    const steel = { ...DEFAULT_PHYSICS, bodies: { cube: body({ stuff: 'steel' }) } }
    const mass = (kind: ShapeKind, id = 'cube'): number => planFor([thing(id, kind, [0, 0, 0])], steel).plan.bodies[0]?.parts.reduce((sum, part) => sum + part.mass, 0) ?? 0
    near(mass('box'), 62.8, 0.1)
    near(mass('tube'), Math.PI * (144 - 64) * 20 * 7.85e-3, 2)
  })

  it('leaves out links that hold on to nothing and says so', () => {
    const { plan, notes } = planFor([thing('a', 'box', [0, 0, 0])], { ...DEFAULT_PHYSICS, links: [link({ id: 'l', kind: 'hinge', a: 'gone', b: 'a' }), link({ id: 'g', kind: 'gear', a: 'gone', b: 'a' })] })
    expect(plan.links).toEqual([])
    expect(plan.gears).toEqual([])
    expect(notes).toHaveLength(2)
  })

  it('gives the same run for the same set-up', async () => {
    const objects = [thing('a', 'box', [0, 100, 0], { rotation: [0.3, 0.5, 0] }), thing('b', 'gear', [5, 200, 0])]
    const [first, second] = [await run(objects, setup({ seconds: 1 })), await run(objects, setup({ seconds: 1 }))]
    expect(first.recording.frames).toEqual(second.recording.frames)
    expect(printOf(first.recording.plan)).toBe(printOf(second.recording.plan))
    expect(printOf(planFor(objects, setup({ seconds: 1, gravity: 1 })).plan)).not.toBe(printOf(first.recording.plan))
  })

  it('notices overlaps, and says how much a run can be trusted', async () => {
    const { recording } = await run([thing('a', 'box', [0, 10, 0]), thing('b', 'box', [10, 10, 0])], setup({ seconds: 1 }))
    expect(recording.summary?.overlaps).toEqual([[0, 1]])
    const falling = planFor([thing('ball', 'sphere', [0, 5000, 0])], setup({ seconds: 1, detail: 'quick' })).plan
    const { most, tolerance } = await compare(falling)
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThan(60)
    expect(tolerance).toBeCloseTo(1.2)
  })

  it('repairs a damaged file and drops what it can’t use', () => {
    const read = restorePhysics({
      settings: { gravity: 1e9, seconds: 'long', detail: 'constructor', air: 1 },
      bodies: { a: { motion: 'fly', mass: -5, velocity: [1, NaN, 'x'], path: [{ at: 2 }, { at: 1 }, 7] }, b: 3 },
      links: [{ id: 'l', kind: 'hinge', a: null, b: 'a', axis: [0, 0, 0], ratio: 0 }, { id: 'x', kind: 'glue', b: 'a' }, { id: 'y', kind: 'ball', a: 'a', b: 'a' }],
      events: [{ id: 'e', do: 'push', what: 'a', at: 999, force: [1e12, 0, 0], lasts: 0 }, { id: 'f', do: 'run', what: 'rm' }],
      loose: ['g', 4]
    })
    expect(read?.settings).toEqual({ ...DEFAULT_PHYSICS.settings, gravity: 50 })
    expect(read?.bodies['a']).toMatchObject({ motion: 'free', mass: 0.001, velocity: [1, 0, 0] })
    expect(read?.bodies['a']?.path.map(({ at }) => at)).toEqual([1, 2])
    expect(read?.links).toHaveLength(1)
    expect(read?.links[0]).toMatchObject({ axis: [0, 0, 1], ratio: -1 })
    expect(read?.events).toEqual([{ id: 'e', do: 'push', what: 'a', at: 180, force: [100_000, 0, 0], lasts: 0.01 }])
    expect(read?.loose).toEqual(['g'])
    expect(restorePhysics(null)).toBeNull()
    expect(restorePhysics(DEFAULT_PHYSICS)).toEqual(DEFAULT_PHYSICS)
  })

  it('says in every table that it is no engineering analysis', async () => {
    const { recording } = await run([thing('a', 'box', [0, 100, 0], { name: '=cmd|"x"' })], setup({ seconds: 1 }))
    const table = tableOf(recording, DEFAULT_PHYSICS, 'Test\nproject')
    expect(table.split('\n')[0]).toBe(`# ${EDUCATIONAL}`)
    expect(table).toContain('"’=cmd|""x"""')
    expect(table.trim().split('\n')).toHaveLength(4 + recording.count)
    expect(Object.keys(MEASURES)).toContain('energy')
    const grown = extend(emptyRecording(recording.plan), { from: 0, count: 2, frames: recording.frames.slice(0, 2 * VALUES), impacts: [] })
    expect(grown.count).toBe(2)
  })
})
