import { DEFAULT_MATERIAL, type ObjectKind, type SceneObject, type Vec3 } from '@shared/scene'
import { isShape, labelOf, OBJECT_COLORS } from './objects'
import { attach, middleOf, outermost, withContents } from './tree'

/** New objects, made without touching the store. */

export function uniqueName(base: string, objects: SceneObject[]): string {
  const names = new Set(objects.map((object) => object.name))
  let number = 1
  while (names.has(`${base} ${number}`)) number++
  return `${base} ${number}`
}

export function makeObject(kind: ObjectKind, objects: SceneObject[], position: Vec3): SceneObject {
  return {
    ...DEFAULT_MATERIAL,
    id: crypto.randomUUID(),
    parentId: null,
    kind,
    name: uniqueName(labelOf(kind), objects),
    color: (isShape(kind) && OBJECT_COLORS[objects.length % OBJECT_COLORS.length]) || '#ffffff',
    brightness: 0.5,
    position,
    rotation: [0, 0, 0],
    scale: [1, 1, 1]
  }
}

/** Puts objects into a new group without moving them. */
export function groupObjects(objects: SceneObject[], ids: string[]): { objects: SceneObject[]; groupId: string | null } {
  const inside = outermost(objects, ids)
  if (inside.length === 0) return { objects, groupId: null }
  const group = makeObject('group', objects, middleOf(objects, inside).toArray())
  // Objects that share a parent stay with it, so a group can be made inside a group.
  const parents = new Set(objects.filter(({ id }) => inside.includes(id)).map((object) => object.parentId))
  const [parentId = null] = parents.size === 1 ? parents : []
  const nested = attach([...objects, group], [group.id], parentId)
  return { objects: attach(nested, inside, group.id), groupId: group.id }
}

/** Copies objects with everything inside them, some way off from the originals. */
export function copyObjects(objects: SceneObject[], ids: string[], [dx, dy, dz]: Vec3): { objects: SceneObject[]; copies: string[]; newIds: ReadonlyMap<string, string> } {
  const sources = outermost(objects, ids)
  const all = [...objects]
  const newIds = new Map(withContents(objects, sources).map(({ id }) => [id, crypto.randomUUID()]))
  for (const source of objects) {
    const id = newIds.get(source.id)
    if (!id) continue
    const [x, y, z] = source.position
    const isSource = sources.includes(source.id)
    const { home, ...rest } = source
    all.push({
      ...rest,
      id,
      name: uniqueName(source.name.replace(/ \d+$/, ''), all),
      parentId: isSource ? source.parentId : (newIds.get(source.parentId ?? '') ?? null),
      // A copy is an object of its own, so it has no place in the original's exploded view.
      position: isSource ? [x + dx, y + dy, z + dz] : source.position,
      ...(home && !isSource ? { home } : {})
    })
  }
  return { objects: all, copies: sources.map((id) => newIds.get(id) ?? id), newIds }
}
