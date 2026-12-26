import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  Line,
  Matrix4,
  Mesh,
  Points,
  SkinnedMesh,
  Vector3,
  type InterleavedBufferAttribute,
  type Material,
  type Object3D
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { ASSET_LIMITS } from '@shared/assets'
import { texturesOf, toStandard } from './materials'
import { ModelError, type Model, type ModelMesh, type ModelPart } from './model'

/** Each part becomes an object in the workspace, and more would make it slow. */
export const MOST_PARTS = 300
const KEPT = ['position', 'normal', 'uv', 'uv1', 'uv2', 'color', 'tangent']
const DAMAGED = 'This file is damaged. Some of its points have no valid place.'

/** Plain decimal numbers. Compressed models use small whole ones, which can't be moved or resized. */
function plain(attribute: BufferAttribute | InterleavedBufferAttribute): BufferAttribute {
  const { count, itemSize } = attribute
  const values = new Float32Array(count * itemSize)
  for (let index = 0; index < count; index++) {
    for (let part = 0; part < itemSize; part++) {
      values[index * itemSize + part] = attribute.getComponent(index, part)
    }
  }
  return new BufferAttribute(values, itemSize)
}

const allFinite = (values: ArrayLike<number>): boolean => {
  for (let index = 0; index < values.length; index++) if (!Number.isFinite(values[index])) return false
  return true
}

/** Many programs leave the directions of an STL file at zero, which would make it look flat. */
function areDirections(normal: BufferAttribute | InterleavedBufferAttribute): boolean {
  for (let index = 0; index < normal.count; index++) {
    const length = Math.hypot(normal.getX(index), normal.getY(index), normal.getZ(index))
    if (!(length > 0.5 && length < 2)) return false
  }
  return true
}

/** A copy with only what the workspace needs, checked, and in the pose the model stands in. */
function readGeometry(mesh: Mesh): BufferGeometry {
  const source: BufferGeometry = mesh.geometry
  const geometry = new BufferGeometry()
  for (const name of KEPT) {
    const attribute = source.getAttribute(name)
    if (attribute) geometry.setAttribute(name, plain(attribute))
  }
  const position = geometry.getAttribute('position')
  if (!position || position.count === 0) return geometry

  const isPosed = mesh instanceof SkinnedMesh || (mesh.morphTargetInfluences ?? []).some((amount) => amount !== 0)
  if (isPosed) {
    const point = new Vector3()
    for (let index = 0; index < position.count; index++) {
      mesh.getVertexPosition(index, point)
      position.setXYZ(index, point.x, point.y, point.z)
    }
    geometry.deleteAttribute('normal')
    geometry.deleteAttribute('tangent')
  }
  if (!allFinite(position.array)) throw new ModelError(DAMAGED)

  if (source.index) {
    const corners = source.index
    const indices = new Uint32Array(corners.count - (corners.count % 3))
    for (let index = 0; index < indices.length; index++) {
      const corner = corners.getX(index)
      if (corner >= position.count) throw new ModelError(DAMAGED)
      indices[index] = corner
    }
    geometry.setIndex(new BufferAttribute(indices, 1))
  }
  const normal = geometry.getAttribute('normal')
  if (!normal || !areDirections(normal)) geometry.computeVertexNormals()
  return geometry
}

/** One geometry for each material, when a mesh has several. */
function split(mesh: Mesh): { geometry: BufferGeometry; material: Material }[] {
  const geometry = readGeometry(mesh)
  const { material } = mesh
  if (!Array.isArray(material)) return [{ geometry, material }]
  const total = geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0
  const pieces = new Map<Material, number[]>()
  for (const { start, count, materialIndex = 0 } of mesh.geometry.groups) {
    const own = material[materialIndex] ?? material[0]
    if (!own) continue
    const list = pieces.get(own) ?? []
    for (let corner = start; corner < Math.min(start + count, total); corner++) {
      list.push(geometry.index ? geometry.index.getX(corner) : corner)
    }
    pieces.set(own, list)
  }
  return [...pieces].map(([own, corners]) => {
    // Without an index, so each piece holds only its own points.
    const whole = new BufferGeometry()
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      const { itemSize } = attribute
      const values = new Float32Array(corners.length * itemSize)
      corners.forEach((corner, at) => {
        for (let part = 0; part < itemSize; part++) values[at * itemSize + part] = attribute.getComponent(corner, part)
      })
      whole.setAttribute(name, new BufferAttribute(values, itemSize))
    }
    return { geometry: whole, material: own }
  })
}

const trianglesIn = (geometry: BufferGeometry): number =>
  Math.floor((geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0) / 3)

const isUniform = (matrix: Matrix4): boolean => {
  const { x, y, z } = new Vector3().setFromMatrixScale(matrix)
  return Math.max(x, y, z) - Math.min(x, y, z) <= 1e-4 * Math.max(x, y, z)
}

const labelOf = (object: Object3D): string => {
  // The glTF loader replaces spaces in names and keeps the real one here.
  const name: unknown = object.userData['name'] ?? object.name
  return typeof name === 'string' ? name.trim().slice(0, 80) : ''
}

/** Joins everything that shares a material, for models with too many parts to handle one by one. */
function join(meshes: ModelMesh[], parts: ModelPart[]): ModelMesh[] {
  const worlds: Matrix4[] = []
  const pieces = new Map<ModelMesh['material'], { name: string; list: BufferGeometry[] }>()
  for (const [index, { parent, matrix, mesh }] of parts.entries()) {
    const world = parent === null ? matrix.clone() : new Matrix4().multiplyMatrices(worlds[parent] ?? new Matrix4(), matrix)
    worlds[index] = world
    const body = mesh === null ? undefined : meshes[mesh]
    if (!body) continue
    const copy = (body.geometry.index ? body.geometry.toNonIndexed() : body.geometry.clone()).applyMatrix4(world)
    if (world.determinant() < 0) turnInsideOut(copy)
    const entry = pieces.get(body.material) ?? { name: body.material.name || body.name, list: [] }
    entry.list.push(copy)
    pieces.set(body.material, entry)
  }
  return [...pieces].map(([material, { name, list }]) => {
    const shared = KEPT.filter((key) => list.every((geometry) => geometry.hasAttribute(key)))
    for (const geometry of list) {
      for (const key of Object.keys(geometry.attributes)) if (!shared.includes(key)) geometry.deleteAttribute(key)
    }
    return { name, material, geometry: mergeGeometries(list) }
  })
}

/** Mirroring swaps the front and back of every triangle, so its corners have to swap as well. */
function turnInsideOut(geometry: BufferGeometry): void {
  for (const attribute of Object.values(geometry.attributes)) {
    const { array, itemSize } = attribute
    for (let at = 0; at + itemSize * 3 <= array.length; at += itemSize * 3) {
      for (let part = 0; part < itemSize; part++) {
        const second = at + itemSize + part
        const third = at + itemSize * 2 + part
        ;[array[second], array[third]] = [array[third] ?? 0, array[second] ?? 0]
      }
    }
  }
}

/** Moves the middle of a body to its origin, so it turns and grows around itself. */
function centre(geometry: BufferGeometry): Vector3 {
  geometry.computeBoundingBox()
  const middle = geometry.boundingBox?.getCenter(new Vector3()) ?? new Vector3()
  geometry.translate(-middle.x, -middle.y, -middle.z)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return middle
}

/**
 * Brings what any loader returns into one form: a list of bodies and the tree they stand in.
 * Projects remember a body by its position in the list, so the order must never change.
 */
export function normalise(root: Object3D, name: string): Model {
  root.updateMatrixWorld(true)
  const warnings: string[] = []
  let meshes: ModelMesh[] = []
  let parts: ModelPart[] = []
  const known = new Map<string, number[]>()
  const middles: Vector3[] = []
  const translated = new Map<Material, ModelMesh['material']>()
  let hasLines = false

  const register = (label: string, geometry: BufferGeometry, material: Material): number => {
    const standard = translated.get(material) ?? toStandard(material, geometry.hasAttribute('color'))
    translated.set(material, standard)
    middles.push(centre(geometry))
    return meshes.push({ name: label, geometry, material: standard }) - 1
  }

  /** Bodies an object has itself, and where they are seen from it. */
  const bodiesOf = (object: Object3D, label: string): { mesh: number; matrix: Matrix4 }[] => {
    if (object instanceof Line || object instanceof Points) hasLines = true
    if (!(object instanceof Mesh)) return []
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material]
    // A pose belongs to one mesh, everything else can be shared.
    const key = `${object instanceof SkinnedMesh ? object.uuid : ''}${object.geometry.uuid} ${materials.map(({ uuid }) => uuid).join()}`
    const ids =
      known.get(key) ??
      split(object)
        .filter(({ geometry }) => trianglesIn(geometry) > 0)
        .map(({ geometry, material }) => register(label || material.name, geometry, material))
    known.set(key, ids)
    const places = [new Matrix4()]
    if (object instanceof InstancedMesh) {
      places.length = 0
      for (let index = 0; index < object.count; index++) {
        const place = new Matrix4()
        object.getMatrixAt(index, place)
        places.push(place)
      }
    }
    return places.flatMap((place) =>
      ids.map((mesh) => {
        const { x, y, z } = middles[mesh] ?? new Vector3()
        return { mesh, matrix: place.clone().multiply(new Matrix4().makeTranslation(x, y, z)) }
      })
    )
  }

  const holdsBody = new Map<Object3D, boolean>()
  const hasBody = (object: Object3D): boolean => {
    const before = holdsBody.get(object)
    if (before !== undefined) return before
    if (object instanceof Line || object instanceof Points) hasLines = true
    const own = object instanceof Mesh && (object.geometry.getAttribute('position')?.count ?? 0) > 0
    // Asks every child, so lines anywhere in the model are noticed.
    const inside = object.children.map(hasBody).some(Boolean)
    holdsBody.set(object, own || inside)
    return own || inside
  }

  const visit = (object: Object3D, parent: number | null, before: Matrix4): void => {
    if (!hasBody(object)) return
    const label = labelOf(object)
    const matrix = before.clone().multiply(object.matrix)
    const bodies = bodiesOf(object, label)
    const children = object.children.filter(hasBody)
    const [body] = bodies
    if (body && bodies.length === 1 && children.length === 0) {
      parts.push({ name: label || meshes[body.mesh]?.name || 'Part', parent, matrix: matrix.multiply(body.matrix), mesh: body.mesh })
      return
    }
    const [only] = children
    // A group around one thing adds nothing. It stays when it stretches, which can't be passed on.
    if (only && bodies.length === 0 && children.length === 1 && isUniform(matrix)) return visit(only, parent, matrix)
    const self = parts.push({ name: label || 'Group', parent, matrix, mesh: null }) - 1
    for (const entry of bodies) {
      parts.push({ name: meshes[entry.mesh]?.material.name || meshes[entry.mesh]?.name || 'Part', parent: self, matrix: entry.matrix, mesh: entry.mesh })
    }
    for (const child of children) visit(child, self, new Matrix4())
  }
  // The outermost group is left out: the workspace gives every model with several parts one of its own.
  let top = [root]
  const outer = new Matrix4()
  for (;;) {
    const [only] = top
    if (!only || top.length > 1 || only instanceof Mesh || !hasBody(only) || !isUniform(only.matrix)) break
    outer.multiply(only.matrix)
    top = only.children.filter(hasBody)
  }
  for (const object of top) visit(object, null, outer)
  if (meshes.length === 0) throw new ModelError('This model has no surfaces in it.')

  let triangles = 0
  for (const { mesh } of parts) triangles += trianglesIn(meshes[mesh ?? -1]?.geometry ?? new BufferGeometry())
  if (triangles > ASSET_LIMITS.triangles) {
    throw new ModelError(`This model has more than ${ASSET_LIMITS.triangles / 1e6} million triangles. Simplify it first, for example in Blender.`)
  }

  if (parts.length > MOST_PARTS) {
    const count = parts.filter(({ mesh }) => mesh !== null).length
    meshes = join(meshes, parts)
    if (meshes.length > MOST_PARTS) throw new ModelError(`This model has ${meshes.length} materials. That’s too many for the workspace.`)
    parts = meshes.map((mesh, index) => {
      const { x, y, z } = centre(mesh.geometry)
      return { name: mesh.name || 'Part', parent: null, matrix: new Matrix4().makeTranslation(x, y, z), mesh: index }
    })
    warnings.push(`It has ${count.toLocaleString()} parts. JAY joined the ones that share a material, so the workspace stays quick.`)
  }
  for (const part of parts) if (part.name === 'Part' && parts.length === 1) part.name = name

  const box = new Box3()
  const worlds: Matrix4[] = []
  for (const [index, { parent, matrix, mesh }] of parts.entries()) {
    const world = parent === null ? matrix.clone() : new Matrix4().multiplyMatrices(worlds[parent] ?? new Matrix4(), matrix)
    worlds[index] = world
    const body = mesh === null ? undefined : meshes[mesh]
    if (!body) continue
    if (body.geometry.boundingBox) box.union(body.geometry.boundingBox.clone().applyMatrix4(world))
  }
  const size = box.getSize(new Vector3())
  if (!allFinite(size.toArray()) || size.length() === 0) throw new ModelError(DAMAGED)
  if (hasLines) warnings.push('Lines and loose points were left out.')
  const textures = new Set(meshes.flatMap(({ material }) => texturesOf(material))).size
  return { meshes, parts, box, triangles, textures, warnings }
}
