import { Matrix4, Vector3 } from 'three'
import type { Link, LinkKind, Physics, TimelineEvent } from '@shared/physics'
import type { SceneObject, Vec3 } from '@shared/scene'
import { boxOf } from '@/features/stage/bounds'
import { worldMatrix } from '@/features/stage/tree'
import { axisIn, rootOf, setupOf } from './plan'

/** Changes to a set-up, made without touching the store. */

const known = (link: Link, ids: ReadonlySet<string>): boolean => ids.has(link.b) && (link.a === null || ids.has(link.a))

/** Leaves out what belonged to objects that were there before and are gone now. */
export function dropFrom(physics: Physics, before: SceneObject[], after: SceneObject[]): Physics {
  const now = new Set(after.map(({ id }) => id))
  const gone = new Set(before.flatMap(({ id }) => (now.has(id) ? [] : [id])))
  if (gone.size === 0) return physics
  const links = physics.links.filter(({ a, b }) => !gone.has(b) && !(a !== null && gone.has(a)))
  const cut = new Set(physics.links.filter((link) => !links.includes(link)).map(({ id }) => id))
  const events = physics.events.filter(({ what }) => !gone.has(what) && !cut.has(what))
  const bodies = Object.entries(physics.bodies).filter(([id]) => !gone.has(id))
  const loose = physics.loose.filter((id) => !gone.has(id))
  const same = links.length === physics.links.length && events.length === physics.events.length && loose.length === physics.loose.length
  if (same && bodies.length === Object.keys(physics.bodies).length) return physics
  return { ...physics, links, events, loose, bodies: Object.fromEntries(bodies) }
}

/** Copies behave like their originals, and a copied mechanism is linked in the same way. */
export function copySetup(physics: Physics, newIds: ReadonlyMap<string, string>, way: Vec3): Physics {
  const bodies = Object.entries(physics.bodies).flatMap(([id, body]) => {
    const copy = newIds.get(id)
    return copy ? [[copy, body] as const] : []
  })
  const originals = new Set(newIds.keys())
  const linkIds = new Map(physics.links.filter((link) => known(link, originals)).map(({ id }) => [id, crypto.randomUUID()]))
  const links = physics.links.flatMap((link): Link[] => {
    const id = linkIds.get(link.id)
    if (!id) return []
    const from = link.from && link.a === null ? (link.from.map((value, axis) => value + (way[axis] ?? 0)) as Vec3) : link.from
    return [{ ...link, id, a: link.a && (newIds.get(link.a) ?? null), b: newIds.get(link.b) ?? link.b, from }]
  })
  const events = physics.events.flatMap((event): TimelineEvent[] => {
    const what = newIds.get(event.what) ?? linkIds.get(event.what)
    return what ? [{ ...event, id: crypto.randomUUID(), what }] : []
  })
  const loose = physics.loose.flatMap((id) => newIds.get(id) ?? [])
  if (bodies.length + links.length + events.length + loose.length === 0) return physics
  return {
    ...physics,
    bodies: { ...physics.bodies, ...Object.fromEntries(bodies) },
    links: [...physics.links, ...links],
    events: [...physics.events, ...events],
    loose: [...physics.loose, ...loose]
  }
}

/** Seen from an object, however it is placed. */
export const pointOn = (objects: SceneObject[], id: string | null, point: Vec3): Vec3 =>
  new Vector3(...point).applyMatrix4(worldMatrix(objects, id).clone().invert()).toArray()
export const axisOn = (objects: SceneObject[], id: string, axis: Vec3): Vec3 =>
  axisIn(new Matrix4().extractRotation(worldMatrix(objects, id)).invert(), axis)

/** Between two objects: the middle of where they meet, or of the gap. */
function between(objects: SceneObject[], a: string, b: string): Vec3 {
  const [first, second] = [boxOf(objects, [a]), boxOf(objects, [b])]
  return first.min.clone().max(second.min).add(first.max.clone().min(second.max)).divideScalar(2).toArray()
}

/** Wheels turn around their own upright axis, everything else around the one that points to the front. */
function usualAxis(objects: SceneObject[], id: string, kind: LinkKind): Vec3 {
  const object = objects.find((entry) => entry.id === id)
  if (kind === 'slider') return axisOn(objects, id, [1, 0, 0])
  if (object && ['gear', 'cylinder', 'tube', 'torus'].includes(object.kind)) return [0, 1, 0]
  return axisOn(objects, id, [0, 0, 1])
}

const SPRING_ROOM = 60

/** A new link with values that make sense for these two. Gears also get the hinges they need. */
export function makeLinks(objects: SceneObject[], physics: Physics, kind: LinkKind, a: string | null, b: string): Link[] {
  const box = boxOf(objects, [b])
  const middle = box.getCenter(new Vector3()).toArray()
  const base = (kindOf: LinkKind, first: string | null, second: string): Link => ({
    id: crypto.randomUUID(),
    kind: kindOf,
    a: first,
    b: second,
    at: pointOn(objects, second, first && kindOf !== 'gear' ? between(objects, first, second) : boxOf(objects, [second]).getCenter(new Vector3()).toArray()),
    axis: usualAxis(objects, second, kindOf),
    from: null,
    limits: null,
    motor: null,
    spring: { length: 0, stiffness: 0.05, damping: 0 },
    ratio: -1
  })
  if (kind === 'spring') {
    const top: Vec3 = [middle[0], box.max.y, middle[2]]
    const from: Vec3 = a ? boxOf(objects, [a]).getCenter(new Vector3()).toArray() : [top[0], top[1] + SPRING_ROOM, top[2]]
    const at = a ? middle : top
    const length = Math.hypot(from[0] - at[0], from[1] - at[1], from[2] - at[2])
    return [{ ...base(kind, a, b), at: pointOn(objects, b, at), from: pointOn(objects, a, from), spring: { length, stiffness: 0.05, damping: 0 } }]
  }
  if (kind !== 'gear' || a === null) return [base(kind, a, b)]
  const widthOf = (id: string): number => {
    const size = boxOf(objects, [id]).getSize(new Vector3())
    return Math.max(size.x, size.y, size.z)
  }
  const rootIn = (id: string | null): string | null => (id === null ? null : rootOf(objects, physics.loose, id))
  const hinges = [a, b].filter((id) => !physics.links.some((link) => link.kind === 'hinge' && [link.a, link.b].some((end) => end !== null && rootIn(end) === rootIn(id))))
  return [...hinges.map((id) => base('hinge', null, id)), { ...base('gear', a, b), ratio: -Math.round((widthOf(a) / widthOf(b)) * 100) / 100 || -1 }]
}

export const withBody = (physics: Physics, id: string, patch: Partial<ReturnType<typeof setupOf>>): Physics => ({
  ...physics,
  bodies: { ...physics.bodies, [id]: { ...setupOf(physics, id), ...patch } }
})
export const withLink = (physics: Physics, id: string, patch: Partial<Link>): Physics => ({
  ...physics,
  links: physics.links.map((link) => (link.id === id ? { ...link, ...patch } : link))
})
export const withoutLink = (physics: Physics, id: string): Physics => ({
  ...physics,
  links: physics.links.filter((link) => link.id !== id),
  events: physics.events.filter(({ what }) => what !== id)
})
export const withEvent = (physics: Physics, event: TimelineEvent): Physics => ({
  ...physics,
  events: [...physics.events.filter(({ id }) => id !== event.id), event].toSorted((a, b) => a.at - b.at)
})
export const withoutEvent = (physics: Physics, id: string): Physics => ({ ...physics, events: physics.events.filter((event) => event.id !== id) })
