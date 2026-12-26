import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { DEFAULT_BODY, DETAILS, PHYSICS_LIMITS, STUFFS, type BodySetup, type Link, type Physics } from '@shared/physics'
import type { SceneObject, Vec3 } from '@shared/scene'
import { boxOf } from '@/features/stage/bounds'
import { isSolid } from '@/features/stage/objects'
import { withContents, worldMatrix } from '@/features/stage/tree'
import { solidOf } from './shapes'
import { NEWTON, type Note, type Plan, type PlanBody, type PlanGear, type PlanLink, type Turn } from './types'

const TURNS = (2 * Math.PI) / 60
const DEGREES = Math.PI / 180
/** How much air a shape holds back, for a ball and for anything with edges. */
const DRAG = { round: 0.47, edged: 1.05 }

/** The object that moves as one piece with the given one. In a loose group that is a part of it. */
export function rootOf(objects: SceneObject[], loose: string[], id: string): string | null {
  const byId = new Map(objects.map((object) => [object.id, object]))
  const line: SceneObject[] = []
  for (let current = byId.get(id); current; current = byId.get(current.parentId ?? '')) line.unshift(current)
  return line.find(({ kind, id: entry }) => kind !== 'group' || !loose.includes(entry))?.id ?? null
}

/** Everything that moves as one piece, in scene order. */
export function rootsOf(objects: SceneObject[], loose: string[]): string[] {
  const roots = new Set(objects.filter(({ kind }) => isSolid(kind)).flatMap(({ id }) => rootOf(objects, loose, id) ?? []))
  return objects.flatMap(({ id }) => (roots.has(id) ? [id] : []))
}

export const setupOf = ({ bodies }: Physics, id: string): BodySetup => bodies[id] ?? DEFAULT_BODY

const pointIn = (matrix: Matrix4, point: Vec3): Vec3 => new Vector3(...point).applyMatrix4(matrix).toArray()
export function axisIn(matrix: Matrix4, axis: Vec3): Vec3 {
  const turn = new Quaternion()
  matrix.decompose(new Vector3(), turn, new Vector3())
  return new Vector3(...axis).normalize().applyQuaternion(turn).toArray()
}

/** Where a link is in the scene, as things stand at the start. */
export function placeOfLink(objects: SceneObject[], link: Link): { at: Vec3; axis: Vec3; from: Vec3 } {
  const onB = worldMatrix(objects, link.b)
  const at = pointIn(onB, link.at)
  const onA = worldMatrix(objects, link.a)
  return { at, axis: axisIn(onB, link.axis), from: link.from ? pointIn(onA, link.from) : link.a ? pointIn(onA, [0, 0, 0]) : at }
}

const median = (values: number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 20

/** Turns a scene and its set-up into plain numbers, and says what it had to leave out. */
export function planFor(objects: SceneObject[], physics: Physics): { plan: Plan; notes: Note[] } {
  const { settings, loose, links, events } = physics
  const notes: Note[] = []
  const all = rootsOf(objects, loose)
  if (all.length > PHYSICS_LIMITS.bodies) notes.push({ id: 'many', text: `Only the first ${PHYSICS_LIMITS.bodies} objects take part.` })
  const released = new Set(events.flatMap((event) => (event.do === 'release' ? [rootOf(objects, loose, event.what)] : [])))
  const sizes: number[] = []

  const bodies = all.slice(0, PHYSICS_LIMITS.bodies).flatMap((id): PlanBody[] => {
    const root = objects.find((object) => object.id === id)
    if (!root) return []
    const setup = setupOf(physics, id)
    const stuff = STUFFS[setup.stuff]
    const position = new Vector3()
    const turn = new Quaternion()
    worldMatrix(objects, id).decompose(position, turn, new Vector3())
    const back = new Matrix4().compose(position, turn, new Vector3(1, 1, 1)).invert()
    const members = withContents(objects, [id]).filter(({ kind }) => isSolid(kind))
    const exact = setup.motion !== 'free' && !released.has(id)
    const solids = members.flatMap((object) => {
      const solid = solidOf(object, back.clone().multiply(worldMatrix(objects, object.id)), exact)
      if (!solid) notes.push({ id: `closed ${object.id}`, text: `${object.name} can’t be opened, so it doesn’t take part.` })
      return solid ? [solid] : []
    })
    if (solids.length === 0) return []
    if (solids.some(({ wrapped }) => wrapped)) {
      notes.push({ id: `wrapped ${id}`, text: `${root.name} is calculated as if it were shrink-wrapped, so its holes and dents are closed.` })
    }
    const parts = solids.flatMap(({ parts: pieces, volume }) =>
      pieces.map((piece) => ({ ...piece, mass: (volume * stuff.density * 1e-6) / pieces.length }))
    )
    const weight = parts.reduce((sum, { mass }) => sum + mass, 0)
    const factor = setup.mass === null || weight <= 0 ? 1 : setup.mass / weight
    const [only] = members
    const round = members.length === 1 && only?.kind === 'sphere'
    const box = boxOf(objects, [id], { frame: back })
    const size = (box.isEmpty() ? new Box3(new Vector3(), new Vector3(1, 1, 1)) : box).getSize(new Vector3())
    sizes.push(Math.max(size.x, size.y, size.z))
    const shape = round ? DRAG.round * (Math.PI / 4) : DRAG.edged
    const { x, y, z, w } = turn
    return [
      {
        id,
        name: root.name,
        motion: setup.motion,
        position: position.toArray(),
        turn: [x, y, z, w] satisfies Turn,
        parts: parts.map((part) => ({ ...part, mass: part.mass * factor })),
        friction: setup.friction ?? stuff.friction,
        bounce: setup.bounce ?? stuff.bounce,
        velocity: setup.velocity,
        spin: setup.spin.map((value) => value * TURNS) as Vec3,
        path: setup.path,
        drag: [size.y * size.z * shape, size.x * size.z * shape, size.x * size.y * shape]
      }
    ]
  })

  const placeIn = (id: string | null): number | null => {
    if (id === null) return -1
    const root = rootOf(objects, loose, id)
    const index = bodies.findIndex((body) => body.id === root)
    return index < 0 ? null : index
  }
  const nameOf = (id: string | null): string => (id === null ? 'the world' : (objects.find((object) => object.id === id)?.name ?? 'something that is gone'))
  const planned: PlanLink[] = []
  const wheels: { link: Link; a: number; b: number }[] = []
  for (const link of links) {
    const a = placeIn(link.a)
    const b = placeIn(link.b)
    if (a === null || b === null) {
      notes.push({ id: link.id, text: `A link between ${nameOf(link.a)} and ${nameOf(link.b)} has nothing to hold on to.` })
      continue
    }
    if (a === b) {
      notes.push({ id: link.id, text: `${nameOf(link.a)} and ${nameOf(link.b)} are one piece, so the link between them does nothing. Let the parts of their group move separately to use it.` })
      continue
    }
    if (link.kind === 'gear') {
      wheels.push({ link, a, b })
      continue
    }
    const { limits, motor, spring, kind } = link
    const hinge = kind === 'hinge'
    planned.push({
      id: link.id,
      kind,
      a,
      b,
      ...placeOfLink(objects, link),
      limits: limits && (hinge ? [limits[0] * DEGREES, limits[1] * DEGREES] : limits),
      motor: motor && { speed: motor.speed * (hinge ? TURNS : 1), force: motor.force * NEWTON },
      spring: { length: spring.length, stiffness: spring.stiffness * NEWTON, damping: spring.damping * NEWTON }
    })
  }
  const gears = wheels.flatMap(({ link, a, b }): PlanGear[] => {
    const hingeOf = (index: number): PlanLink | undefined => planned.find((entry) => entry.kind === 'hinge' && (entry.b === index || entry.a === index))
    const [onA, onB] = [hingeOf(a), hingeOf(b)]
    if (!onA || !onB || a < 0) {
      notes.push({ id: link.id, text: `Gears need a hinge each. Give ${nameOf(onA && a >= 0 ? link.b : link.a)} one first.` })
      return []
    }
    return [{ id: link.id, a, b, axisA: onA.axis, axisB: onB.axis, ratio: link.ratio }]
  })

  const plan: Plan = {
    bodies,
    links: planned,
    gears,
    events: events.map((event) => (event.do === 'motor' || links.some(({ id }) => id === event.what) ? event : { ...event, what: rootOf(objects, loose, event.what) ?? event.what })),
    gravity: settings.gravity * 1000,
    ground: settings.ground ? { friction: settings.groundFriction } : null,
    air: settings.air,
    seconds: settings.seconds,
    rate: DETAILS[settings.detail].rate,
    unit: Math.min(1000, Math.max(1, median(sizes)))
  }
  return { plan, notes }
}

/** The same for plans that give the same run. */
export function printOf(plan: Plan): string {
  return JSON.stringify(plan, (_, value: unknown) => {
    if (!(value instanceof Float32Array || value instanceof Uint32Array)) return value
    let sum = 7
    for (const entry of value) sum = (sum * 31 + Math.round(entry * 1000)) % 2147483647
    return `${value.length} ${sum}`
  })
}
