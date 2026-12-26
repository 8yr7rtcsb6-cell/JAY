import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { SceneObject, Transform } from '@shared/scene'

export const SMALLEST_SCALE = 0.02

/** Everything that depends on which object belongs to which. No React and no state. */

export const childrenOf = (objects: SceneObject[], parentId: string | null): SceneObject[] =>
  objects.filter((object) => object.parentId === parentId)

const find = (objects: SceneObject[], id: string | null): SceneObject | undefined =>
  id === null ? undefined : objects.find((object) => object.id === id)

function ancestorsOf(objects: SceneObject[], id: string): SceneObject[] {
  const line: SceneObject[] = []
  let current = find(objects, find(objects, id)?.parentId ?? null)
  while (current) {
    line.push(current)
    current = find(objects, current.parentId)
  }
  return line
}

/** The given objects and everything attached to them, in scene order. */
export function withContents(objects: SceneObject[], ids: string[]): SceneObject[] {
  const wanted = new Set(ids)
  return objects.filter(
    ({ id }) => wanted.has(id) || ancestorsOf(objects, id).some((ancestor) => wanted.has(ancestor.id))
  )
}

/** Leaves out objects that already come along with another one in the list. */
export const outermost = (objects: SceneObject[], ids: string[]): string[] =>
  ids.filter((id) => !ancestorsOf(objects, id).some((ancestor) => ids.includes(ancestor.id)))

/** What a click on an object means: the outermost group around it, or the object itself. */
export const clickTarget = (objects: SceneObject[], id: string): string =>
  ancestorsOf(objects, id).findLast(({ kind }) => kind === 'group')?.id ?? id

function matrixOf({ position, rotation, scale }: Transform): Matrix4 {
  return new Matrix4().compose(
    new Vector3(...position),
    new Quaternion().setFromEuler(new Euler(...rotation)),
    new Vector3(...scale)
  )
}

export function transformOf(matrix: Matrix4): Transform {
  const position = new Vector3()
  const turn = new Quaternion()
  const scale = new Vector3()
  matrix.decompose(position, turn, scale)
  const { x, y, z } = new Euler().setFromQuaternion(turn)
  return { position: position.toArray(), rotation: [x, y, z], scale: scale.toArray() }
}

/** Where an object is in the scene. */
export function worldMatrix(objects: SceneObject[], id: string | null): Matrix4 {
  const object = find(objects, id)
  if (!object) return new Matrix4()
  return worldMatrix(objects, object.parentId).multiply(matrixOf(object))
}

export const canAttach = (objects: SceneObject[], ids: string[], parentId: string | null): boolean =>
  parentId === null ||
  (find(objects, parentId)?.kind !== 'lamp' &&
    !withContents(objects, ids).some(({ id }) => id === parentId))

/**
 * Attaches objects to another one without moving them. A turned object inside one that is stretched
 * unevenly can change shape a little, because position, rotation and scale can't express a skew.
 */
export function attach(objects: SceneObject[], ids: string[], parentId: string | null): SceneObject[] {
  if (!canAttach(objects, ids, parentId)) return objects
  const toParent = worldMatrix(objects, parentId).invert()
  return objects.map((object) => {
    if (!ids.includes(object.id) || object.parentId === parentId) return object
    const place = toParent.clone().multiply(worldMatrix(objects, object.id))
    const home =
      object.home && new Vector3(...object.home).applyMatrix4(worldMatrix(objects, object.parentId)).applyMatrix4(toParent)
    return { ...object, parentId, ...transformOf(place), ...(home ? { home: home.toArray() } : {}) }
  })
}

/** Applies a change that is meant in the scene, such as "to the right", to objects at any depth. */
export function changeInScene(
  objects: SceneObject[],
  ids: string[],
  change: (middle: Vector3) => Matrix4
): (Transform & { id: string })[] {
  return outermost(objects, ids).map((id) => {
    const world = worldMatrix(objects, id)
    const moved = change(new Vector3().setFromMatrixPosition(world)).multiply(world)
    const parent = worldMatrix(objects, find(objects, id)?.parentId ?? null)
    return { id, ...transformOf(parent.invert().multiply(moved)) }
  })
}

/** The middle of some objects, in the scene. */
export function middleOf(objects: SceneObject[], ids: string[]): Vector3 {
  const middle = new Vector3()
  for (const id of ids) middle.add(new Vector3().setFromMatrixPosition(worldMatrix(objects, id)))
  return middle.divideScalar(Math.max(1, ids.length))
}

/** Dissolves groups. What was inside stays where it is. */
export function dissolve(objects: SceneObject[], groupIds: string[]): SceneObject[] {
  let next = objects
  for (const id of groupIds) {
    const group = find(next, id)
    if (group?.kind !== 'group') continue
    const inside = childrenOf(next, id).map((child) => child.id)
    next = attach(next, inside, group.parentId).filter((object) => object.id !== id)
  }
  return next
}
