import { create } from 'zustand'
import {
  DEFAULT_LIGHT,
  type Lighting,
  type Material,
  type ObjectKind,
  type SceneData,
  type SceneObject,
  type Transform,
  type Vec3
} from '@shared/scene'
import { DEFAULT_PHYSICS, type Physics } from '@shared/physics'
import type { WorkspaceCommand } from '@shared/workspace'
import { runCommands } from '@/features/stage/commands'
import { copyObjects, groupObjects, makeObject } from '@/features/stage/make'
import { isShape, isSolid, LAMP_HEIGHT, SHAPE_INFO } from '@/features/stage/objects'
import { attach, canAttach, dissolve, outermost, withContents } from '@/features/stage/tree'
import { copySetup, dropFrom } from '@/lib/physics/setup'

export type Tool = 'select' | 'translate' | 'rotate' | 'scale'

/** Millimetres between two places an object snaps to. */
export const GRID_STEPS = [1, 5, 10]

const HISTORY_LIMIT = 100
/** Changes of the same thing within this time are one step to undo, such as dragging a slider. */
const SAME_EDIT_MS = 800
/** What sliders and colour pickers change. Typed values and switches are always their own step. */
const GRADUAL = ['color', 'opacity', 'roughness', 'metalness', 'brightness', 'sun', 'sunColor', 'direction', 'height', 'ambient']

/** Names a change that arrives in many small steps, or returns nothing for any other change. */
function gradual(target: string, patch: object): string {
  const [key = '', ...more] = Object.keys(patch)
  return more.length === 0 && GRADUAL.includes(key) ? `${target} ${key}` : ''
}

/** Everything that needs no file. */
export type BasicKind = Exclude<ObjectKind, 'mesh'>
type NewObject = Omit<SceneObject, 'id' | 'parentId'> & { parent: number | null }

/** Gives new objects their ids and parents. A second copy of a whole model gets a number. */
function adopt(objects: SceneObject[], made: NewObject[]): SceneObject[] {
  const ids = made.map(() => crypto.randomUUID())
  const names = new Set(objects.map(({ name }) => name))
  const copyName = (name: string): string => {
    let copy = name
    for (let count = 2; names.has(copy); count++) copy = `${name} ${count}`
    return copy
  }
  return made.map(({ parent, ...object }, index): SceneObject => ({
    ...object,
    id: ids[index] ?? '',
    // Parts keep the names from the file.
    name: index === 0 ? copyName(object.name) : object.name,
    parentId: parent === null ? null : (ids[parent] ?? null)
  }))
}

type Scene = Required<SceneData>
const sceneOf = ({ objects, light, physics }: Scene): Scene => ({ objects, light, physics })

interface StudioState extends Scene {
  /** In the order they were picked. */
  selectedIds: string[]
  tool: Tool
  snap: boolean
  gridStep: number
  past: Scene[]
  future: Scene[]
  /** The chat message whose commands made the latest change, so it can offer to undo them. */
  builtBy: string | null
  /** Replaces the scene and starts a fresh undo history. */
  open: (scene: SceneData) => void
  select: (id: string | null) => void
  /** Adds an object to the selection, or takes it out. */
  toggle: (id: string) => void
  selectMany: (ids: string[]) => void
  selectAll: () => void
  setTool: (tool: Tool) => void
  toggleSnap: () => void
  setGridStep: (gridStep: number) => void
  /** Without a position, the object goes to the first free spot on the grid. */
  add: (kind: BasicKind, position?: [x: number, z: number]) => void
  /** Adds an imported model. Each parent is a position in the list. */
  insert: (made: NewObject[]) => void
  /**
   * Puts new models in the place of others, in one step. What isn't part of a model, such as a lamp
   * attached to it, stays.
   */
  replace: (swaps: { ids: string[]; made: NewObject[] }[]) => void
  /** Gives each object a material of its own, in one step. */
  repaint: (materials: { id: string; material: Material }[]) => void
  /** Several objects at once are one step to undo. */
  move: (places: ({ id: string } & Transform)[]) => void
  update: (id: string, patch: Partial<Omit<SceneObject, 'id' | 'kind' | 'parentId'>>) => void
  /** Changes the material of everything selected, including what is inside. */
  paint: (material: Partial<Material>) => void
  setLight: (light: Partial<Lighting>) => void
  /** Changes how things behave. Changes with the same `what` in quick succession are one step to undo. */
  setPhysics: (physics: Physics, what?: string) => void
  attach: (ids: string[], parentId: string | null) => void
  group: () => void
  ungroup: () => void
  duplicate: () => void
  remove: () => void
  /**
   * Carries out structured commands as one step to undo, and returns what changed in words.
   * Throws a `Refusal` and changes nothing when one of them can't be done.
   */
  run: (commands: WorkspaceCommand[], refs: ReadonlyMap<string, string>, answers?: string) => string
  undo: () => void
  redo: () => void
}

const SPACING = 35

function freeSpot(objects: SceneObject[]): [number, number] {
  const taken = (x: number, z: number): boolean =>
    objects.some(
      ({ parentId, position }) =>
        parentId === null && Math.hypot(position[0] - x, position[2] - z) < SPACING * 0.8
    )
  // Walk outwards in square rings.
  for (let ring = 0; ring < 20; ring++) {
    for (let x = -ring; x <= ring; x++) {
      for (let z = -ring; z <= ring; z++) {
        const onRing = Math.max(Math.abs(x), Math.abs(z)) === ring
        if (onRing && !taken(x * SPACING, z * SPACING)) return [x * SPACING, z * SPACING]
      }
    }
  }
  return [0, 0]
}

export const useStudio = create<StudioState>()((set, get) => {
  let lastEdit = { what: '', at: 0 }

  const commit = (scene: Partial<Scene>, extra: Partial<StudioState> = {}, what = ''): void => {
    const before = sceneOf(get())
    const { past } = get()
    const at = Date.now()
    const continues = what !== '' && what === lastEdit.what && at - lastEdit.at < SAME_EDIT_MS
    lastEdit = { what, at }
    set({
      ...scene,
      // What is gone has no weight and no links any more. Undo brings all of it back.
      ...(scene.objects ? { physics: dropFrom(scene.physics ?? before.physics, before.objects, scene.objects) } : {}),
      past: continues ? past : [...past, before].slice(-HISTORY_LIMIT),
      future: [],
      builtBy: null,
      ...extra
    })
  }

  const travel = (scene: Scene, past: Scene[], future: Scene[]): void => {
    lastEdit = { what: '', at: 0 }
    const there = new Set(scene.objects.map(({ id }) => id))
    const selectedIds = get().selectedIds.filter((id) => there.has(id))
    set({ ...scene, past, future, selectedIds, builtBy: null })
  }

  return {
    objects: [],
    light: DEFAULT_LIGHT,
    physics: DEFAULT_PHYSICS,
    selectedIds: [],
    tool: 'translate',
    snap: true,
    gridStep: 5,
    past: [],
    future: [],
    builtBy: null,

    open: ({ objects, light, physics = DEFAULT_PHYSICS }) => {
      lastEdit = { what: '', at: 0 }
      set({ objects, light, physics, selectedIds: [], past: [], future: [], builtBy: null })
    },
    select: (id) => set({ selectedIds: id === null ? [] : [id] }),
    toggle: (id) => {
      const { selectedIds } = get()
      const rest = selectedIds.filter((entry) => entry !== id)
      set({ selectedIds: rest.length < selectedIds.length ? rest : [...rest, id] })
    },
    selectMany: (selectedIds) => set({ selectedIds }),
    selectAll: () =>
      set({ selectedIds: outermost(get().objects, get().objects.map(({ id }) => id)) }),
    setTool: (tool) => set({ tool }),
    toggleSnap: () => set({ snap: !get().snap }),
    setGridStep: (gridStep) => set({ gridStep, snap: true }),

    add: (kind, at) => {
      const { objects } = get()
      const [x, z] = at ?? freeSpot(objects)
      const height = isShape(kind) ? SHAPE_INFO[kind].restHeight : LAMP_HEIGHT
      const object = makeObject(kind, objects, [x, height, z])
      commit({ objects: [...objects, object] }, { selectedIds: [object.id] })
    },

    insert: (made) => {
      const { objects } = get()
      const added = adopt(objects, made)
      const [root] = added
      if (root) commit({ objects: [...objects, ...added] }, { selectedIds: [root.id] })
    },

    replace: (swaps) => {
      let { objects } = get()
      const selectedIds: string[] = []
      for (const { ids, made } of swaps) {
        const inside = withContents(objects, ids)
        const lamps = inside.filter(({ id, kind }) => kind === 'lamp' && !ids.includes(id)).map(({ id }) => id)
        const freed = attach(objects, lamps, null)
        const gone = new Set(inside.map(({ id }) => id).filter((id) => !lamps.includes(id)))
        const rest = freed.filter(({ id }) => !gone.has(id))
        const added = adopt(rest, made)
        if (added[0]) selectedIds.push(added[0].id)
        objects = [...rest, ...added]
      }
      if (selectedIds.length > 0) commit({ objects }, { selectedIds })
    },

    repaint: (materials) => {
      const byId = new Map(materials.map(({ id, material }) => [id, material]))
      commit({ objects: get().objects.map((object) => ({ ...object, ...byId.get(object.id) })) })
    },

    move: (places) => {
      const byId = new Map(places.map((place) => [place.id, place]))
      commit({ objects: get().objects.map((object) => ({ ...object, ...byId.get(object.id) })) })
    },

    update: (id, patch) => {
      const objects = get().objects.map((object) =>
        object.id === id ? { ...object, ...patch } : object
      )
      commit({ objects }, {}, gradual(id, patch))
    },

    paint: (material) => {
      const { objects, selectedIds } = get()
      const painted = new Set(withContents(objects, selectedIds).filter(({ kind }) => isSolid(kind)))
      commit(
        { objects: objects.map((object) => (painted.has(object) ? { ...object, ...material } : object)) },
        {},
        gradual(selectedIds.join(), material)
      )
    },

    setLight: (patch) => {
      commit({ light: { ...get().light, ...patch } }, {}, gradual('light', patch))
    },
    setPhysics: (physics, what = '') => commit({ physics }, {}, what && `physics ${what}`),

    attach: (ids, parentId) => {
      const { objects } = get()
      const moving = outermost(objects, ids)
      const changes = objects.some(({ id, parentId: now }) => moving.includes(id) && now !== parentId)
      if (changes && canAttach(objects, moving, parentId)) {
        commit({ objects: attach(objects, moving, parentId) })
      }
    },

    group: () => {
      const { objects, selectedIds } = get()
      const { objects: next, groupId } = groupObjects(objects, selectedIds)
      if (groupId) commit({ objects: next }, { selectedIds: [groupId] })
    },

    ungroup: () => {
      const { objects, selectedIds } = get()
      const groups = objects.filter(({ id, kind }) => kind === 'group' && selectedIds.includes(id))
      if (groups.length === 0) return
      const groupIds = groups.map(({ id }) => id)
      const freed = objects.filter(({ parentId }) => parentId !== null && groupIds.includes(parentId))
      const next = dissolve(objects, groupIds)
      const there = new Set(next.map(({ id }) => id))
      const selected = new Set([...selectedIds, ...freed.map(({ id }) => id)].filter((id) => there.has(id)))
      commit({ objects: next }, { selectedIds: [...selected] })
    },

    duplicate: () => {
      const { objects, selectedIds, physics } = get()
      const way: Vec3 = [20, 0, 20]
      const { objects: next, copies, newIds } = copyObjects(objects, selectedIds, way)
      if (copies.length > 0) commit({ objects: next, physics: copySetup(physics, newIds, way) }, { selectedIds: copies })
    },

    remove: () => {
      const { objects, selectedIds } = get()
      if (selectedIds.length === 0) return
      const gone = new Set(withContents(objects, selectedIds))
      commit({ objects: objects.filter((object) => !gone.has(object)) }, { selectedIds: [] })
    },

    run: (commands, refs, answers) => {
      const { objects, selectedIds } = get()
      const result = runCommands({ objects, selectedIds }, commands, refs)
      if (result.objects === objects) set({ selectedIds: result.selectedIds })
      else commit({ objects: result.objects }, { selectedIds: result.selectedIds, builtBy: answers ?? null })
      return result.report
    },

    undo: () => {
      const { past, future } = get()
      const previous = past.at(-1)
      if (previous) travel(previous, past.slice(0, -1), [sceneOf(get()), ...future])
    },

    redo: () => {
      const { past, future } = get()
      const [next, ...rest] = future
      if (next) travel(next, [...past, sceneOf(get())], rest)
    }
  }
})
