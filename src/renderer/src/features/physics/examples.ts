import { DEFAULT_BODY, DEFAULT_PHYSICS, type BodySetup, type Link, type Physics } from '@shared/physics'
import { DEFAULT_LIGHT, DEFAULT_MATERIAL, type SceneData, type SceneObject, type ShapeKind, type Vec3 } from '@shared/scene'
import { OBJECT_COLORS } from '@/features/stage/objects'
import type { Measure } from '@/lib/physics/recording'

export interface Example {
  id: string
  name: string
  /** Also saved as what the project is about. */
  about: string
  /** What the graph shows first, when that isn't the speed. */
  measure?: Measure
  make: () => SceneData
}

type Look = Partial<Pick<SceneObject, 'rotation' | 'scale' | 'color' | 'metalness' | 'roughness'>>
type Loose = Partial<Omit<Physics, 'settings'>> & { settings?: Partial<Physics['settings']> }

/** Collects objects, so each example reads like a list of what is in it. */
class Bench {
  readonly objects: SceneObject[] = []
  readonly bodies: Record<string, BodySetup> = {}

  add(name: string, kind: ShapeKind, position: Vec3, look: Look = {}, body?: Partial<BodySetup>): string {
    const id = crypto.randomUUID()
    const color = OBJECT_COLORS[this.objects.length % OBJECT_COLORS.length] ?? '#ffffff'
    this.objects.push({ ...DEFAULT_MATERIAL, id, parentId: null, kind, name, color, brightness: 0.5, position, rotation: [0, 0, 0], scale: [1, 1, 1], ...look })
    if (body) this.bodies[id] = { ...DEFAULT_BODY, ...body }
    return id
  }

  done({ settings, ...rest }: Loose = {}): SceneData {
    return { objects: this.objects, light: DEFAULT_LIGHT, physics: { ...DEFAULT_PHYSICS, ...rest, bodies: this.bodies, settings: { ...DEFAULT_PHYSICS.settings, ...settings } } }
  }
}

const link = (extra: Partial<Link> & Pick<Link, 'kind' | 'b'>): Link => ({
  id: crypto.randomUUID(),
  a: null,
  at: [0, 0, 0],
  axis: [0, 0, 1],
  from: null,
  limits: null,
  motor: null,
  spring: { length: 0, stiffness: 0.05, damping: 0 },
  ratio: -1,
  ...extra
})

const STEEL: Look = { color: '#b8c4d6', metalness: 0.9, roughness: 0.3 }
const DARK: Look = { color: '#33496f' }

export const EXAMPLES: Example[] = [
  {
    id: 'bounce',
    name: 'Falling and bouncing',
    about: 'Three balls fall from the same height. They land together, whatever they weigh, and bounce as their material lets them.',
    make: () => {
      const bench = new Bench()
      bench.add('Rubber ball', 'sphere', [-45, 132, 0], { color: '#ff8f6b' }, { stuff: 'rubber' })
      bench.add('Steel ball', 'sphere', [0, 132, 0], STEEL, { stuff: 'steel' })
      bench.add('Wooden ball', 'sphere', [45, 132, 0], { color: '#c99a62' }, { stuff: 'wood' })
      return bench.done({ settings: { seconds: 3 } })
    }
  },
  {
    id: 'ramp',
    name: 'Ramp and friction',
    about: 'Three blocks on a ramp of 25°. A block slides once the friction is less than tan(25°), which is 0.47. Friction is the average of the block’s and the ramp’s.',
    make: () => {
      const bench = new Bench()
      const slope = (25 * Math.PI) / 180
      const turn: Look = { rotation: [0, 0, -slope] }
      // The top of the ramp goes through this point.
      const middle: Vec3 = [-20, 62, 0]
      const onRamp = (along: number, up: number, z: number): Vec3 => [middle[0] + along * Math.cos(slope) + up * Math.sin(slope), middle[1] - along * Math.sin(slope) + up * Math.cos(slope), z]
      bench.add('Ramp', 'box', onRamp(0, -3, 0), { ...turn, ...DARK, scale: [12, 0.3, 5] }, { motion: 'still', stuff: 'wood', friction: 0.4 })
      bench.add('Ice block', 'box', onRamp(-95, 10, -32), { ...turn, color: '#bfe9ff' }, { stuff: 'ice' })
      bench.add('Plastic block', 'box', onRamp(-95, 10, 0), { ...turn, color: '#38b6ff' }, { stuff: 'plastic', friction: 0.4 })
      bench.add('Rubber block', 'box', onRamp(-95, 10, 32), { ...turn, color: '#ff8f6b' }, { stuff: 'rubber' })
      return bench.done({ settings: { seconds: 3 } })
    }
  },
  {
    id: 'pendulum',
    name: 'Pendulums',
    about: 'Three pendulums of different length. A longer one swings more slowly: T = 2π · √(L / g), whatever it weighs. For 60, 90 and 120 mm that makes about 0.49, 0.60 and 0.70 s.',
    make: () => {
      const bench = new Bench()
      const links: Link[] = []
      const start = 0.3
      ;[60, 90, 120].forEach((length, index) => {
        const z = (index - 1) * 40
        const pivot: Vec3 = [0, 150, z]
        const id = bench.add(`Pendulum ${length} mm`, 'sphere', [length * Math.sin(start), pivot[1] - length * Math.cos(start), z], { ...STEEL, scale: [0.8, 0.8, 0.8] }, { stuff: 'steel' })
        const at: Vec3 = [(-length * Math.sin(start)) / 0.8, (length * Math.cos(start)) / 0.8, 0]
        links.push(link({ kind: 'hinge', b: id, at }))
      })
      return bench.done({ links, settings: { seconds: 5, ground: false } })
    }
  },
  {
    id: 'cradle',
    name: 'Passing on a push',
    about: 'One ball rolls into a row on ice. Its speed goes through the row, and the last ball leaves almost as fast.',
    make: () => {
      const bench = new Bench()
      const ball: Partial<BodySetup> = { stuff: 'steel', bounce: 1, friction: 0 }
      bench.add('First ball', 'sphere', [-110, 12, 0], { ...STEEL, color: '#38e1ff' }, { ...ball, velocity: [250, 0, 0] })
      for (let index = 0; index < 4; index++) bench.add(`Ball ${index + 2}`, 'sphere', [index * 24.5, 12, 0], STEEL, ball)
      return bench.done({ settings: { seconds: 2, groundFriction: 0, detail: 'fine' } })
    }
  },
  {
    id: 'dominoes',
    name: 'Dominoes',
    about: 'A short push at the start is enough for the whole row. The energy comes from the dominoes themselves, as each one falls.',
    make: () => {
      const bench = new Bench()
      const first = Array.from({ length: 14 }, (_, index) => {
        const around = (index / 13) * Math.PI * 0.9
        const position: Vec3 = [-90 * Math.cos(around), 20, 30 - 90 * Math.sin(around)]
        return bench.add(`Domino ${index + 1}`, 'box', position, { scale: [0.25, 2, 1], rotation: [0, Math.PI / 2 - around, 0] }, { stuff: 'wood' })
      })[0]
      return bench.done({ settings: { seconds: 4 }, events: first ? [{ id: crypto.randomUUID(), at: 0.5, do: 'push', what: first, force: [0, 0, -0.01], lasts: 0.12 }] : [] })
    }
  },
  {
    id: 'crank',
    name: 'Crank and piston',
    about: 'A motor turns the crank, the rod carries that to the piston, and the piston only slides. Turning becomes moving back and forth. The motor turns round after three seconds.',
    make: () => {
      const bench = new Bench()
      const [crankLength, rodLength, height] = [30, 90, 60]
      const crank = bench.add('Crank', 'box', [crankLength / 2 - 60, height, 0], { scale: [2, 0.5, 0.4], color: '#ffb65c' }, { stuff: 'steel' })
      const rod = bench.add('Rod', 'box', [crankLength + rodLength / 2 - 60, height, 9], { scale: [4.8, 0.35, 0.3], color: '#38b6ff' }, { stuff: 'aluminium' })
      const piston = bench.add('Piston', 'cylinder', [crankLength + rodLength - 60, height, 0], { rotation: [0, 0, Math.PI / 2], scale: [1.4, 1.2, 1.4], ...STEEL }, { stuff: 'steel' })
      const turning = link({ kind: 'hinge', b: crank, at: [-crankLength / 2 / 2, 0, 0], motor: { speed: 60, force: 500 } })
      const links = [
        turning,
        link({ kind: 'hinge', a: crank, b: rod, at: [-rodLength / 2 / 4.8, 0, -4.5 / 0.3] }),
        link({ kind: 'hinge', a: rod, b: piston, at: [0, 0, 0] }),
        link({ kind: 'slider', b: piston, axis: [0, 1, 0] })
      ]
      return bench.done({ links, events: [{ id: crypto.randomUUID(), at: 3, do: 'motor', what: turning.id, speed: -60 }], settings: { seconds: 6, ground: false } })
    }
  },
  {
    id: 'gears',
    name: 'Gears',
    about: 'A small wheel with a motor drives one twice as big. The big one turns half as fast and the other way round, with twice the torque.',
    measure: 'spin',
    make: () => {
      const bench = new Bench()
      const small = bench.add('Small wheel', 'gear', [-27, 45, 0], { rotation: [Math.PI / 2, 0, 0], color: '#ffb65c' }, { stuff: 'steel' })
      const big = bench.add('Big wheel', 'gear', [14, 45, 0], { rotation: [Math.PI / 2, Math.PI / 12, 0], scale: [2, 1, 2], color: '#38b6ff' }, { stuff: 'steel' })
      const links = [
        link({ kind: 'hinge', b: small, axis: [0, 1, 0], motor: { speed: 30, force: 200 } }),
        link({ kind: 'hinge', b: big, axis: [0, 1, 0] }),
        link({ kind: 'gear', a: small, b: big, ratio: -0.5 })
      ]
      return bench.done({ links, settings: { seconds: 6, ground: false } })
    }
  },
  {
    id: 'spring',
    name: 'Weight on a spring',
    about: 'A weight of 100 g on a spring. How fast it bobs depends on the weight and the stiffness only: T = 2π · √(m / k).',
    measure: 'height',
    make: () => {
      const bench = new Bench()
      const weight = bench.add('Weight', 'cylinder', [0, 90, 0], STEEL, { stuff: 'steel', mass: 100 })
      return bench.done({ links: [link({ kind: 'spring', b: weight, at: [0, 10, 0], from: [0, 160, 0], spring: { length: 60, stiffness: 0.05, damping: 0 } })], settings: { seconds: 5, ground: false } })
    }
  },
  {
    id: 'lift',
    name: 'Lift and drop',
    about: 'The platform follows positions on the timeline. It lifts a load, turns, and then a held block is let go above it.',
    make: () => {
      const bench = new Bench()
      bench.add('Platform', 'box', [0, 3, 0], { ...DARK, scale: [4, 0.3, 4] }, {
        motion: 'path',
        stuff: 'wood',
        path: [
          { at: 1.5, move: [0, 40, 0], turn: [0, 0, 0] },
          { at: 3, move: [0, 40, 0], turn: [0, 90, 0] },
          { at: 4.5, move: [60, 10, 0], turn: [0, 90, 0] }
        ]
      })
      bench.add('Load', 'cylinder', [18, 16, 0], { color: '#38b6ff' }, { stuff: 'wood' })
      const held = bench.add('Held block', 'box', [-15, 130, 0], { color: '#ffb65c' }, { motion: 'still', stuff: 'wood' })
      return bench.done({ events: [{ id: crypto.randomUUID(), at: 3.2, do: 'release', what: held }], settings: { seconds: 6 } })
    }
  }
]
