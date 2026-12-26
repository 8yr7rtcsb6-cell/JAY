import type { Physics } from './physics'
export const SHAPE_KINDS = [
  'box',
  'sphere',
  'cylinder',
  'cone',
  'pyramid',
  'wedge',
  'prism',
  'dome',
  'capsule',
  'torus',
  'tube',
  'gear'
] as const
export type ShapeKind = (typeof SHAPE_KINDS)[number]

/** A lamp gives light. A group only holds other objects. A mesh is a body from an imported model. */
export const OBJECT_KINDS = [...SHAPE_KINDS, 'lamp', 'group', 'mesh'] as const
export type ObjectKind = (typeof OBJECT_KINDS)[number]
export type Vec3 = [number, number, number]

export interface Material {
  /** CSS hex colour. For a lamp, the colour of its light. */
  color: string
  /** The rest goes from 0 to 1. */
  opacity: number
  roughness: number
  metalness: number
  wireframe: boolean
}

export interface Transform {
  /** Millimetres, Y up, seen from the parent. */
  position: Vec3
  /** Radians. */
  rotation: Vec3
  scale: Vec3
}

/** Which body of which asset a mesh shows, and how to bring it into millimetres with Y up. */
export interface MeshSource {
  asset: string
  /** Position in the list that `lib/models` makes of the file. */
  mesh: number
  /** Millimetres per unit in the file. */
  scale: number
  up: 'y' | 'z'
}

export interface SceneObject extends Transform, Material {
  id: string
  kind: ObjectKind
  name: string
  /** The object this one is attached to and moves along with. */
  parentId: string | null
  /** Where the object belongs while an exploded view shows it somewhere else. Seen from the parent. */
  home?: Vec3
  /** For lamps, 0 to 1. */
  brightness: number
  /** Every mesh has one, and nothing else. */
  source?: MeshSource
}

/** The light of the whole scene. */
export interface Lighting {
  /** 0 to 1, also for `ambient`. */
  sun: number
  sunColor: string
  /** Degrees around the scene, 0 to 360. */
  direction: number
  /** Degrees above the grid. */
  height: number
  /** Soft light from all around. */
  ambient: number
  shadows: boolean
}

export const SUN_HEIGHT = { min: 10, max: 90 }

export interface SceneData {
  objects: SceneObject[]
  light: Lighting
  /** How the objects behave in the physics sandbox. Missing until someone sets something up there. */
  physics?: Physics
}

export interface Project extends SceneData {
  id: string
  name: string
  updatedAt: number
  /** What this is for, in the user’s words. JAY can bring it up later. */
  about?: string
}

export const DEFAULT_MATERIAL: Omit<Material, 'color'> = {
  opacity: 1,
  roughness: 0.4,
  metalness: 0,
  wireframe: false
}

export const DEFAULT_LIGHT: Lighting = {
  sun: 0.6,
  sunColor: '#ffffff',
  direction: 35,
  height: 55,
  ambient: 0.5,
  shadows: true
}

/**
 * Makes sure the objects form a tree. An unknown parent, a lamp as a parent or a circle would make
 * objects disappear, so those move to the top level instead.
 */
export function repairTree(objects: SceneObject[]): SceneObject[] {
  const kept = new Map<string, SceneObject>()
  for (const object of objects) if (!kept.has(object.id)) kept.set(object.id, object)
  for (const { id } of [...kept.values()]) {
    const seen = new Set([id])
    let current = kept.get(id)
    while (current?.parentId) {
      const parent = kept.get(current.parentId)
      if (!parent || parent.kind === 'lamp' || seen.has(parent.id)) {
        kept.set(current.id, { ...current, parentId: null })
        break
      }
      seen.add(parent.id)
      current = parent
    }
  }
  return [...kept.values()]
}
