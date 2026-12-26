import { Box3, Matrix4, Vector3 } from 'three'
import type { SceneObject } from '@shared/scene'
import { boxOf } from './bounds'
import { changeInScene, childrenOf, outermost, withContents } from './tree'

/** Space between parts that would otherwise still touch, in millimetres. */
const GAP = 4
const STEPS = 400

export interface Parts {
  moving: string[]
  /** A body its parts are attached to. It stays where it is. */
  fixed: string | null
}

/** What can be taken apart: several objects, what a group holds, or what is attached to a body. */
export function partsOf(objects: SceneObject[], ids: string[]): Parts {
  const solid = (id: string): boolean => !boxOf(objects, [id]).isEmpty() && objects.some((object) => object.id === id && object.kind !== 'lamp')
  const top = outermost(objects, ids).filter(solid)
  const [only] = top
  if (top.length !== 1 || !only) return { moving: top, fixed: null }
  const inside = childrenOf(objects, only).map(({ id }) => id).filter(solid)
  const body = objects.find(({ id }) => id === only)
  if (body?.kind !== 'group') return { moving: inside, fixed: inside.length > 0 ? only : null }
  return inside.length === 1 ? partsOf(objects, inside) : { moving: inside, fixed: null }
}

export const isExploded = (objects: SceneObject[], ids: string[]): boolean =>
  withContents(objects, ids).some(({ home }) => home)

/** Puts parts back where they belong. */
export function collapse(objects: SceneObject[], ids: string[]): SceneObject[] {
  const inside = new Set(withContents(objects, ids))
  return objects.map((object) => {
    if (!inside.has(object) || !object.home) return object
    const { home, ...rest } = object
    return { ...rest, position: home }
  })
}

/**
 * How far each box has to go from the common middle until none touch. Every box keeps its
 * direction, so the order of an assembly stays readable. `body` stays where it is.
 */
export function separate(boxes: Map<string, Box3>, body: Box3 | null, amount: number, up: Vector3): { shifts: Map<string, Vector3>; placed: Box3[]; whole: Box3 } {
  const whole = [...boxes.values(), ...(body ? [body] : [])].reduce((sum, box) => sum.union(box), new Box3())
  const middle = (body ?? whole).getCenter(new Vector3())
  const size = whole.getSize(new Vector3()).length()

  const away = (id: string): Vector3 => (boxes.get(id) ?? whole).getCenter(new Vector3()).sub(middle)
  const placed: Box3[] = body ? [body] : []
  const shifts = new Map<string, Vector3>()
  for (const id of [...boxes.keys()].toSorted((a, b) => away(a).length() - away(b).length())) {
    const box = boxes.get(id)
    if (!box) continue
    const direction = away(id)
    const distance = direction.length()
    // Parts on one spot, such as a rod in a tube, come out at the top.
    if (distance < size * 0.02) direction.copy(up)
    else direction.divideScalar(distance)
    const isFree = (shift: Vector3): boolean => {
      const there = box.clone().translate(shift).expandByScalar(GAP * amount - 0.001)
      return !placed.some((other) => other.intersectsBox(there))
    }
    const shift = direction.clone().multiplyScalar(distance < size * 0.02 && placed.length === 0 ? 0 : distance * amount)
    for (let step = 0; step < STEPS && !isFree(shift); step++) shift.addScaledVector(direction, Math.max(0.5, size / 100))
    placed.push(box.clone().translate(shift))
    shifts.set(id, shift)
  }
  return { shifts, placed, whole }
}

/** Moves parts away from their common middle until none touch, and remembers where they belong. */
export function explode(objects: SceneObject[], { moving, fixed }: Parts, amount: number): SceneObject[] {
  const boxes = new Map(moving.map((id) => [id, boxOf(objects, [id])]))
  const body = fixed ? boxOf(objects, [fixed], { alone: true }) : null
  const { shifts, placed, whole } = separate(boxes, body, amount, new Vector3(0, 1, 0))

  // Nothing sinks into the floor that stood on it before.
  const lowest = placed.reduce((bottom, box) => Math.min(bottom, box.min.y), Infinity)
  const lift = !fixed && whole.min.y > -0.01 && lowest < 0 ? -lowest : 0
  const changed = new Map(
    moving.flatMap((id) =>
      changeInScene(objects, [id], () => new Matrix4().makeTranslation((shifts.get(id) ?? new Vector3()).add(new Vector3(0, lift, 0))))
    ).map(({ id, position }) => [id, position])
  )
  return objects.map((object) => {
    const position = changed.get(object.id)
    return position ? { ...object, position, home: object.home ?? object.position } : object
  })
}

