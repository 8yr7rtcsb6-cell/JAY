import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { Refusal } from '@shared/fields'
import type { ObjectKind, SceneObject, Vec3 } from '@shared/scene'
import {
  FARTHEST,
  FINISHES,
  MOST_NEW_OBJECTS,
  MOST_OBJECTS,
  type Command,
  type Layout,
  type WorkspaceCommand
} from '@shared/workspace'
import { axesOf, boxOf } from './bounds'
import { sizeOf } from './body'
import { collapse, explode, isExploded, partsOf } from './explode'
import { copyObjects, groupObjects, makeObject, uniqueName } from './make'
import { isSolid, LAMP_HEIGHT } from './objects'
import { changeInScene, dissolve, outermost, withContents, worldMatrix } from './tree'

const ROW_GAP = 10
/** Where a chain of changes, each allowed by itself, has to end. */
const LARGEST = 5000
const TOUCHING = 0.01

/** Shapes that are round, or the same on all sides, seen from above. */
const ROUND: ObjectKind[] = ['cylinder', 'cone', 'pyramid', 'prism', 'dome', 'capsule', 'torus', 'tube', 'gear']

type Factors = [number | undefined, number | undefined, number | undefined]

const centerOf = (box: Box3): Vector3 => box.getCenter(new Vector3())
const spanOf = (box: Box3): Vector3 => box.getSize(new Vector3())
const translation = (x: number, y: number, z: number): Matrix4 => new Matrix4().makeTranslation(x, y, z)
const around = (middle: Vector3, change: Matrix4): Matrix4 =>
  new Matrix4().makeTranslation(middle).multiply(change).multiply(new Matrix4().makeTranslation(middle.clone().negate()))

const tidy = (value: number): string => String(Math.round(value * 10) / 10)

function describeSize(kind: ObjectKind, { x, y, z }: Vector3): string {
  const same = tidy(x) === tidy(y) && tidy(y) === tidy(z)
  if (same) return kind === 'sphere' ? `${tidy(x)} mm across` : `${tidy(x)} mm on every side`
  if (ROUND.includes(kind) && tidy(x) === tidy(z)) return `${tidy(y)} mm tall and ${tidy(x)} mm across`
  return `${tidy(x)} mm wide, ${tidy(y)} mm tall and ${tidy(z)} mm deep`
}

function list(names: string[]): string {
  const shown = names.length > 6 ? [...names.slice(0, 4), `${names.length - 4} more`] : names
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

/**
 * A round object stays round when only one of its sides is given, and a ball stays a ball.
 * `upright` is the side its axis runs along.
 */
function keepRound(kind: ObjectKind, scale: Vec3, given: Factors, upright: number): Factors {
  const [first, ...more] = given.filter((factor) => factor !== undefined)
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.001 * Math.abs(a)
  if (kind === 'sphere' && first && more.length === 0 && near(scale[0], scale[1]) && near(scale[1], scale[2])) return [first, first, first]
  if (!ROUND.includes(kind) || !near(scale[0], scale[2])) return given
  const [a = 0, b = 2] = [0, 1, 2].filter((side) => side !== upright)
  const both = given[a] ?? given[b]
  return given.map((factor, side) => (side === upright ? factor : (factor ?? both))) as Factors
}

export interface CommandResult {
  objects: SceneObject[]
  selectedIds: string[]
  /** What changed, in words. */
  report: string
}

/**
 * Carries out checked commands on a scene and returns a new one. All of them happen, or none: the
 * first that can't be done throws a `Refusal` that says why.
 */
export function runCommands(
  scene: { objects: SceneObject[]; selectedIds: string[] },
  commands: WorkspaceCommand[],
  refs: ReadonlyMap<string, string>
): CommandResult {
  let { objects } = scene
  let selected: string[] | null = null
  let touched: string[] = []
  const known = new Map(refs)
  /** Names as the commands gave them, before a number made them unique. */
  const given = new Map<string, string>()
  const fresh: string[] = []
  const created: string[] = []
  const said: string[] = []

  const find = (id: string): SceneObject => {
    const object = objects.find((entry) => entry.id === id)
    if (!object) throw new Refusal('One of the objects is no longer there')
    return object
  }
  const exists = (id: string): boolean => objects.some((object) => object.id === id)
  const label = (ids: string[]): string => {
    const [only] = ids
    return ids.length === 1 && only ? find(only).name : `${ids.length} objects`
  }
  const top = (): string[] => objects.filter(({ parentId }) => parentId === null).map(({ id }) => id)

  /** Small models use names instead of refs. What these commands made comes first. */
  const idByName = (name: string): string | undefined => {
    const made = given.get(name)
    if (made && exists(made)) return made
    const [found, ...more] = objects.filter((object) => object.name === name)
    if (more.length > 0) throw new Refusal(`There are ${more.length + 1} objects called ${name}. Select the one you mean`)
    return found?.id
  }

  const idsOf = (what: string[]): string[] => {
    const ids = what.flatMap((ref) => {
      if (ref === 'selected') return scene.selectedIds.filter(exists)
      if (ref === 'all') return top()
      if (ref === 'new') return fresh.filter(exists)
      const id = known.get(ref) ?? idByName(ref)
      if (!id || !exists(id)) throw new Refusal(`“${ref}” isn’t in the workspace any more`)
      return [id]
    })
    const targets = outermost(objects, [...new Set(ids)])
    if (targets.length === 0) throw new Refusal('There is nothing to change')
    touched = targets
    return targets
  }

  const change = (ids: string[], build: (middle: Vector3) => Matrix4): void => {
    const places = new Map(changeInScene(objects, ids, build).map((place) => [place.id, place]))
    objects = objects.map((object) => {
      const place = places.get(object.id)
      return place ? { ...object, ...place } : object
    })
  }
  const box = (ids: string[]): Box3 => {
    const found = boxOf(objects, ids)
    if (found.isEmpty()) throw new Refusal(`I don’t know the size of ${label(ids)}, because it is empty or its file isn’t open`)
    return found
  }
  /** Puts the middle of the objects over a spot and their underside at a height. */
  const placeAt = (ids: string[], x: number, bottom: number, z: number): void => {
    const now = box(ids)
    const middle = centerOf(now)
    change(ids, () => translation(x - middle.x, bottom - now.min.y, z - middle.z))
  }
  const rename = (id: string, name: string): void => {
    given.set(name, id)
    const others = objects.filter((object) => object.id !== id)
    let free = name
    for (let count = 2; others.some((object) => object.name === free); count++) free = `${name} ${count}`
    objects = objects.map((object) => (object.id === id ? { ...object, name: free } : object))
  }
  const makeRoom = (count: number): void => {
    if (objects.length + count - scene.objects.length > MOST_NEW_OBJECTS) {
      throw new Refusal(`That’s more than ${MOST_NEW_OBJECTS} new objects at once`)
    }
    if (objects.length + count > MOST_OBJECTS) throw new Refusal(`A scene can hold ${MOST_OBJECTS} objects`)
  }

  /** The first spot next to everything else, in square rings around the middle. */
  const freeSpot = (id: string): [x: number, z: number] => {
    const { x: width, z: depth } = spanOf(box([id]))
    const taken = top().filter((other) => other !== id).map((other) => boxOf(objects, [other])).filter((other) => !other.isEmpty())
    const step = Math.max(35, Math.ceil((Math.max(width, depth) + ROW_GAP) / 5) * 5)
    const isFree = (x: number, z: number): boolean =>
      taken.every(
        ({ min, max }) =>
          x + width / 2 < min.x - 1 || x - width / 2 > max.x + 1 || z + depth / 2 < min.z - 1 || z - depth / 2 > max.z + 1
      )
    for (let ring = 0; ring < 20; ring++) {
      for (let row = -ring; row <= ring; row++) {
        for (let column = -ring; column <= ring; column++) {
          if (Math.max(Math.abs(row), Math.abs(column)) === ring && isFree(column * step, row * step)) return [column * step, row * step]
        }
      }
    }
    return [0, 0]
  }

  /**
   * Models build around the middle of the scene, whatever stands there already. Something new that
   * goes right through older things moves beside them. Anything placed on purpose stays.
   */
  const makeWay = (): void => {
    const [whole, ...rest] = outermost(objects, fresh.filter(exists))
    if (!whole || rest.length > 0 || find(whole).kind !== 'group' || created.length < 2) return
    const inside = new Set(withContents(objects, [whole]).map(({ id }) => id))
    if (scene.objects.some(({ id }) => inside.has(id))) return
    const mine = boxOf(objects, [whole])
    if (mine.isEmpty()) return
    const { x, z } = centerOf(mine)
    if (Math.abs(x) > 5 || Math.abs(z) > 5 || Math.abs(mine.min.y) > 1) return
    const core = mine.clone().expandByScalar(-1)
    if (!top().some((id) => id !== whole && boxOf(objects, [id]).intersectsBox(core))) return
    placeAt([whole], ...withHeight(freeSpot(whole), mine.min.y))
    said.push('The middle was taken, so it stands beside the rest.')
  }

  const create = (command: Command<'create'>): void => {
    const { shape, place, size: wanted, axis, degrees, finish, opacity, color } = command
    makeRoom(1)
    const made = makeObject(shape, objects, [0, 0, 0])
    const size = sizeOf(made)
    if (size) {
      const given = wanted.map((length, side) => (length === null ? undefined : length / (size[side] || 1))) as Factors
      made.scale = keepRound(shape, [1, 1, 1], given, 1).map((factor) => factor ?? 1) as Vec3
    } else if (wanted.some((length) => length !== null)) throw new Refusal('A lamp has no size')
    Object.assign(made, finish && FINISHES[finish], opacity !== undefined && { opacity }, color && { color })
    objects = [...objects, made]
    if (command.name) rename(made.id, command.name)
    if (axis && degrees) change([made.id], () => rotation(axis, degrees))

    const before = fresh.at(-1)
    const [x, bottom, z] = place
    const height0 = bottom ?? (shape === 'lamp' ? LAMP_HEIGHT : 0)
    if (x !== null || z !== null) placeAt([made.id], x ?? 0, height0, z ?? 0)
    else if (bottom && before) {
      // "On top" without a place means on top of what came before.
      const below = centerOf(box([before]))
      placeAt([made.id], below.x, height0, below.z)
    } else placeAt([made.id], ...withHeight(freeSpot(made.id), height0))
    fresh.push(made.id)
    created.push(made.id)
    if (command.ref) known.set(command.ref, made.id)
  }

  const resizeTo = (id: string, { width, height, depth, proportional }: Command<'resize'>): void => {
    const object = find(id)
    const axes = axesOf(objects, id)
    const toOwn = axes.clone().invert()
    const alone = object.kind !== 'group'
    const own = boxOf(objects, [id], { frame: toOwn, alone })
    if (own.isEmpty()) throw new Refusal(`I don’t know the size of ${object.name}, because it is empty or its file isn’t open`)
    const span = spanOf(own).toArray()
    const wanted = [width, height, depth]
    let factors = wanted.map((length, side) => {
      const now = span[side] ?? 0
      if (length === undefined) return undefined
      if (now < 0.001) throw new Refusal(`${object.name} is flat, so that side can’t be changed`)
      return length / now
    }) as Factors
    const [only] = factors.filter((factor) => factor !== undefined)
    if (proportional) factors = [only, only, only]
    else {
      const upward = new Vector3().setFromMatrixColumn(toOwn.clone().multiply(worldMatrix(objects, id)), 1).toArray().map(Math.abs)
      factors = keepRound(object.kind, object.scale, factors, upward.indexOf(Math.max(...upward)))
    }
    const [x = 1, y = 1, z = 1] = factors
    const grown = around(centerOf(own), new Matrix4().makeScale(x, y, z))
    const before = box([id])
    change([id], () => axes.clone().multiply(grown).multiply(toOwn))
    placeAt([id], centerOf(before).x, before.min.y, centerOf(before).z)
  }

  const resize = (command: Command<'resize'>): void => {
    const ids = idsOf(command.what)
    const solid = ids.filter((id) => find(id).kind !== 'lamp')
    if (solid.length === 0) throw new Refusal('A lamp has no size to change')
    for (const id of solid) {
      if (!command.factor) {
        resizeTo(id, command)
        continue
      }
      const { factor } = command
      const now = box([id])
      const foot = centerOf(now).setY(now.min.y)
      change([id], () => around(foot, new Matrix4().makeScale(factor, factor, factor)))
    }
    const [only] = solid
    if (solid.length === 1 && only) {
      const alone = find(only).kind !== 'group'
      const own = boxOf(objects, [only], { frame: axesOf(objects, only).invert(), alone })
      said.push(`${label(solid)} is now ${describeSize(find(only).kind, spanOf(own))}.`)
    } else said.push(command.factor ? `${label(solid)} are now ${tidy(command.factor * 100)}% of the size they had.` : `Resized ${label(solid)}.`)
  }

  const move = ({ what, x, z, bottom, dx = 0, dy = 0, dz = 0 }: Command<'move'>): void => {
    const ids = idsOf(what)
    const steps = new Vector3(dx, dy, dz)
    if (x !== undefined || z !== undefined || bottom !== undefined) {
      const now = box(ids)
      const middle = centerOf(now)
      if (x !== undefined) steps.x = x - middle.x
      if (z !== undefined) steps.z = z - middle.z
      if (bottom !== undefined) steps.y = bottom - now.min.y
    }
    change(ids, () => new Matrix4().makeTranslation(steps))
    said.push(`Moved ${label(ids)} by ${tidy(steps.length())} mm.`)
  }

  const turn = ({ what, axis, degrees }: Command<'turn'>): void => {
    const ids = idsOf(what)
    for (const id of ids) {
      const before = boxOf(objects, [id])
      const middle = before.isEmpty() ? new Vector3().setFromMatrixPosition(worldMatrix(objects, id)) : centerOf(before)
      change([id], () => around(middle, rotation(axis, degrees)))
      // What stood on the floor still does.
      if (!before.isEmpty() && Math.abs(before.min.y) < TOUCHING) change([id], () => translation(0, -boxOf(objects, [id]).min.y, 0))
    }
    said.push(`Turned ${label(ids)} by ${tidy(Math.abs(degrees))}°${axis === 'y' ? '' : ` around ${axis.toUpperCase()}`}.`)
  }

  const paint = ({ what, color, finish, opacity, wireframe }: Command<'paint'>): void => {
    const ids = idsOf(what)
    const inside = new Set(withContents(objects, ids))
    const surface = {
      ...(finish && FINISHES[finish]),
      ...(opacity === undefined ? {} : { opacity }),
      ...(wireframe === undefined ? {} : { wireframe })
    }
    objects = objects.map((object) => {
      if (!inside.has(object)) return object
      // A lamp has a colour, but no surface.
      const reached = isSolid(object.kind) || (object.kind === 'lamp' && ids.includes(object.id))
      return reached ? { ...object, ...(color ? { color } : {}), ...(isSolid(object.kind) ? surface : {}) } : object
    })
    said.push(`Changed the look of ${label(ids)}.`)
  }

  /** Lines objects up without turning them. The first one is where it starts. */
  const lineUp = (ids: string[], layout: Layout, gap: number, axis: 'x' | 'z' = 'x'): void => {
    const boxes = ids.map((id) => box([id]))
    const all = boxes.reduce((sum, entry) => sum.union(entry), new Box3())
    const middle = centerOf(all)
    const floor = all.min.y
    const sides = boxes.map(spanOf)
    const widest = Math.max(...sides.map(({ x }) => x)) + gap
    const deepest = Math.max(...sides.map(({ z }) => z)) + gap
    const start = centerOf(boxes[0] ?? all)
    switch (layout) {
      case 'row': {
        const total = sides.reduce((sum, side) => sum + side[axis], 0) + gap * (ids.length - 1)
        let edge = middle[axis] - total / 2
        for (const [index, id] of ids.entries()) {
          const length = sides[index]?.[axis] ?? 0
          const along = edge + length / 2
          placeAt([id], axis === 'x' ? along : middle.x, floor, axis === 'z' ? along : middle.z)
          edge += length + gap
        }
        return
      }
      case 'stack': {
        let height = floor
        for (const [index, id] of ids.entries()) {
          placeAt([id], start.x, height, start.z)
          height += (sides[index]?.y ?? 0) + gap
        }
        return
      }
      case 'grid': {
        const columns = Math.ceil(Math.sqrt(ids.length))
        const rows = Math.ceil(ids.length / columns)
        for (const [index, id] of ids.entries()) {
          const column = (index % columns) - (columns - 1) / 2
          const row = Math.floor(index / columns) - (rows - 1) / 2
          placeAt([id], middle.x + column * widest, floor, middle.z + row * deepest)
        }
        return
      }
      case 'circle': {
        const step = (Math.PI * 2) / ids.length
        const across = Math.max(...sides.map(({ x, z }) => Math.hypot(x, z))) + gap
        const radius = across / 2 / Math.sin(step / 2)
        for (const [index, id] of ids.entries()) {
          placeAt([id], middle.x + Math.sin(index * step) * radius, floor, middle.z + Math.cos(index * step) * radius)
        }
        return
      }
      case 'center':
        for (const [index, id] of ids.entries()) placeAt([id], start.x, boxes[index]?.min.y ?? floor, start.z)
    }
  }

  const group = (ids: string[], name: string | undefined, usual: string): string => {
    makeRoom(1)
    const { objects: next, groupId } = groupObjects(objects, ids)
    if (!groupId) throw new Refusal('There is nothing to group')
    objects = next
    if (name) rename(groupId, name)
    else if (usual) objects = objects.map((object) => (object.id === groupId ? { ...object, name: uniqueName(usual, objects) } : object))
    fresh.push(groupId)
    touched = [groupId]
    return groupId
  }

  const assemble = ({ what, layout, name }: Command<'assemble'>): void => {
    const ids = idsOf(what)
    const { moving, fixed } = partsOf(objects, ids)
    const shared = new Set(moving.map((id) => find(id).parentId))
    const [parentId = null] = shared
    const isOne = shared.size === 1 && parentId !== null
    if (isExploded(objects, ids)) {
      objects = collapse(objects, ids)
      if (!isOne && moving.length > 1) group(moving, name, 'Assembly')
      said.push(`Put ${moving.length === 1 ? 'the part' : `${moving.length} parts`} back together.`)
      return
    }
    if (moving.length < 2 || fixed) throw new Refusal('It takes at least two separate parts to assemble something')
    const footprint = (id: string): number => {
      const { x, z } = spanOf(box([id]))
      return x * z
    }
    const how = layout ?? 'stack'
    const order = layout ? moving : moving.toSorted((a, b) => footprint(b) - footprint(a))
    lineUp(order, how, 0)
    const whole = isOne ? parentId : group(moving, name, 'Assembly')
    const way = {
      stack: layout ? 'stacked them in that order' : 'stacked them with the widest at the bottom',
      row: 'joined them side by side',
      center: 'put them on one axis'
    }[how]
    said.push(`Assembled ${moving.length} parts into ${find(whole).name}: I ${way}.`)
  }

  const run = (command: WorkspaceCommand): void => {
    switch (command.do) {
      case 'create':
        return create(command)
      case 'resize':
        return resize(command)
      case 'move':
        return move(command)
      case 'turn':
        return turn(command)
      case 'paint':
        return paint(command)
      case 'rename': {
        const [id, ...more] = idsOf(command.what)
        if (!id || more.length > 0) throw new Refusal('Only one object at a time can get a name')
        const before = find(id).name
        rename(id, command.name)
        said.push(`${before} is called ${find(id).name} now.`)
        return
      }
      case 'copy': {
        const ids = idsOf(command.what)
        const { count = 1 } = command
        makeRoom(withContents(objects, ids).length * count)
        const { x: width } = spanOf(box(ids))
        const { dx = command.dy === undefined && command.dz === undefined ? width + ROW_GAP : 0, dy = 0, dz = 0 } = command
        const name = label(ids)
        for (let index = 1; index <= count; index++) {
          const made = copyObjects(objects, ids, [0, 0, 0])
          objects = made.objects
          change(made.copies, () => translation(dx * index, dy * index, dz * index))
          fresh.push(...made.copies)
        }
        said.push(count === 1 ? `Copied ${name}.` : `Made ${count} copies of ${name}.`)
        return
      }
      case 'delete': {
        const ids = idsOf(command.what)
        said.push(`Deleted ${label(ids)}.`)
        const gone = new Set(withContents(objects, ids))
        objects = objects.filter((object) => !gone.has(object))
        return
      }
      case 'arrange': {
        const given = idsOf(command.what)
        const [only] = given
        // Arranging one group means what is in it.
        const ids = given.length === 1 && only && find(only).kind === 'group' ? partsOf(objects, given).moving : given
        if (ids.length < 2) throw new Refusal('It takes at least two objects to arrange something')
        lineUp(ids, command.layout, command.gap ?? (command.layout === 'stack' ? 0 : ROW_GAP), command.axis)
        said.push(`Arranged ${ids.length} objects ${{ row: 'in a row', stack: 'in a stack', grid: 'in a grid', circle: 'in a circle', center: 'on one axis' }[command.layout]}.`)
        return
      }
      case 'assemble':
        return assemble(command)
      case 'explode': {
        const ids = idsOf(command.what)
        objects = collapse(objects, ids)
        const parts = partsOf(objects, ids)
        if (parts.moving.length + Number(parts.fixed !== null) < 2) {
          throw new Refusal(`${label(ids)} is a single piece, so there is nothing to take apart`)
        }
        objects = explode(objects, parts, command.amount ?? 1)
        said.push(`Exploded view of ${label(ids)}. Say “put it back together” to close it.`)
        return
      }
      case 'collapse': {
        const ids = idsOf(command.what)
        if (!isExploded(objects, ids)) throw new Refusal('There is no exploded view to close')
        objects = collapse(objects, ids)
        said.push(`${label(ids)} is back together.`)
        return
      }
      case 'group': {
        const id = group(idsOf(command.what), command.name, '')
        said.push(`Grouped as ${find(id).name}.`)
        return
      }
      case 'ungroup': {
        const ids = idsOf(command.what).filter((id) => find(id).kind === 'group')
        if (ids.length === 0) throw new Refusal('That isn’t a group')
        const freed = objects.filter(({ parentId }) => parentId !== null && ids.includes(parentId)).map(({ id }) => id)
        said.push(`Ungrouped ${label(ids)}.`)
        objects = dissolve(objects, ids)
        touched = freed
        return
      }
      case 'ground': {
        const ids = idsOf(command.what)
        for (const id of ids) change([id], () => translation(0, -box([id]).min.y, 0))
        said.push(`${label(ids)} ${ids.length === 1 ? 'stands' : 'stand'} on the grid.`)
        return
      }
      case 'select':
        selected = idsOf(command.what)
        said.push(`${label(selected)} selected.`)
    }
  }

  for (const command of commands) run(command)
  makeWay()
  checkResult(scene.objects, objects)

  const names = created.filter(exists).map((id) => find(id))
  const [first] = names
  if (names.length === 1 && first) {
    const { kind, name, id } = first
    const own = boxOf(objects, [id], { frame: axesOf(objects, id).invert(), alone: true })
    said.unshift(kind === 'lamp' ? `Created ${name}.` : `Created ${name}, ${describeSize(kind, spanOf(own))}.`)
  } else if (names.length > 1) said.unshift(`Created ${names.length} objects: ${list(names.map(({ name }) => name))}.`)
  const lines = said.length > 6 ? [...said.slice(0, 5), `And ${said.length - 5} more changes.`] : said

  const made = outermost(objects, fresh.filter(exists))
  const next = selected ?? (made.length > 0 ? made : touched)
  return { objects, selectedIds: next.filter(exists), report: lines.join(' ') }
}

function rotation(axis: 'x' | 'y' | 'z', degrees: number): Matrix4 {
  const direction = new Vector3(Number(axis === 'x'), Number(axis === 'y'), Number(axis === 'z'))
  return new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(direction, (degrees * Math.PI) / 180))
}

const withHeight = ([x, z]: [x: number, z: number], height: number): [number, number, number] => [x, height, z]

/** Every number is in range by itself, but many steps together could still lead anywhere. */
function checkResult(before: SceneObject[], after: SceneObject[]): void {
  const same = new Set(before)
  for (const object of after) {
    if (same.has(object) || object.kind === 'group') continue
    const box = boxOf(after, [object.id], { alone: true })
    if (box.isEmpty()) continue
    const span = Math.max(...spanOf(box).toArray())
    const reach = Math.max(...box.min.toArray().map(Math.abs), ...box.max.toArray().map(Math.abs))
    if (!Number.isFinite(reach) || span > LARGEST || reach > LARGEST + FARTHEST) throw new Refusal(`${object.name} would become too large or end up too far away`)
    if (span < 0.05) throw new Refusal(`${object.name} would become too small to see`)
  }
}
