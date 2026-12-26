import { Matrix4, Vector3, type BufferGeometry, type MeshStandardMaterial } from 'three'
import { create } from 'zustand'
import { extensionOf, UNITS, type Asset, type AssetChange, type AssetLibrary, type AssetReply, type AssetUpload } from '@shared/assets'
import { CAD_LIMITS } from '@shared/cad'
import type { MeshSource, SceneObject } from '@shared/scene'
import { boundsOf } from '@/features/forge/export'
import { GRID_SIZE } from '@/features/stage/Surroundings'
import { transformOf, withContents, worldMatrix } from '@/features/stage/tree'
import { reveal } from '@/features/stage/ViewControls'
import type { Picked, Problem } from '@/lib/models/gather'
import { gather } from '@/lib/models/gather'
import { loadModel } from '@/lib/models/load'
import { release, toClose } from '@/lib/models/idle'
import { ModelError, type Model } from '@/lib/models/model'
import { bake, fitFor, objectsFor, realSize } from '@/lib/models/place'
import { takePreview } from '@/lib/models/preview'
import { useCad } from './cad'
import { useProjects } from './projects'
import { useStudio } from './studio'
import { useUi } from './ui'

type Opened = { status: 'loading' } | { status: 'ready'; model: Model } | { status: 'failed'; message: string }

interface AssetsState extends AssetLibrary {
  /** Models that were opened since JAY started, by asset. */
  opened: Partial<Record<string, Opened>>
  /** What an import is doing right now. */
  progress: string | null
  problems: Problem[]
  hydrate: (library: AssetLibrary) => void
  /** Puts models into the library, and into the workspace too when `place` is given. */
  importFiles: (files: Picked[], place?: { at?: [x: number, z: number] }) => Promise<void>
  dismissProblems: () => void
  /** Opens the model unless it is open already. Null when that fails. */
  ensure: (id: string) => Promise<Model | null>
  addToScene: (id: string, at?: [x: number, z: number]) => Promise<boolean>
  /** Shows a CAD design in the workspace. An older version of it there is replaced where it is. */
  placeDesign: (design: { id: string; name: string }, glb: Uint8Array<ArrayBuffer>) => Promise<boolean>
  /** Puts what Blender made in the place of the objects it was made from. The file has Z up. */
  placeEdited: (ids: string[], name: string, stl: Uint8Array<ArrayBuffer>) => Promise<void>
  change: (change: AssetChange) => Promise<void>
  setFolders: (folders: string[]) => Promise<void>
  renameFolder: (from: string, to: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

/** Millimetres between a new model and what is there already. */
const GAP = 10

const STEP_FILES = ['step', 'stp']

const waiting = new Map<string, Promise<Model | null>>()
const baked = new Map<string, BufferGeometry>()
/** When each open model was last asked for. */
const asked = new Map<string, number>()

const messageOf = (error: unknown): string => {
  if (error instanceof ModelError) return error.message
  console.error('Could not open a model', error)
  return 'JAY couldn’t open this model. The file may be damaged.'
}

/** To the right of everything, or in front of it once the grid ends there. */
function spotBeside(objects: SceneObject[], asset: Asset): [x: number, z: number] {
  const taken = boundsOf(objects)
  if (taken.isEmpty()) return [0, 0]
  const fit = fitFor(asset)
  const [width, , depth] = realSize(asset)
  const middle = taken.getCenter(new Vector3())
  const place = (value: number): number => Math.round(value / GAP) * GAP
  const x = taken.max.x + GAP + (width * fit) / 2
  if (x < GRID_SIZE / 2) return [place(x + GAP / 2), place(middle.z)]
  return [place(middle.x), place(taken.max.z + GAP * 1.5 + (depth * fit) / 2)]
}

/** Lets the window draw before work that keeps it busy. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))

export const useAssets = create<AssetsState>()((set, get) => {
  const keep = (id: string, state: Opened): void => {
    asked.set(id, Date.now())
    set({ opened: { ...get().opened, [id]: state } })
    if (state.status === 'ready') tidy()
  }
  const close = (ids: string[]): void => {
    if (ids.length === 0) return
    const opened = { ...get().opened }
    for (const id of ids) {
      const state = opened[id]
      if (state?.status === 'ready') release(state.model)
      delete opened[id]
      asked.delete(id)
      for (const [key, geometry] of baked) {
        if (!key.startsWith(`${id} `)) continue
        geometry.dispose()
        baked.delete(key)
      }
    }
    set({ opened })
  }
  /** Without this, every model anyone looks at would stay in memory until JAY closes. */
  const tidy = (): void => {
    const { past, future, objects } = useStudio.getState()
    const inUse = assetsIn([...past, ...future, { objects }])
    const open = Object.entries(get().opened).flatMap(([id, state]) =>
      state?.status === 'ready' ? [{ id, triangles: state.model.triangles, at: asked.get(id) ?? 0 }] : []
    )
    close(toClose(open, inUse, Date.now()))
  }
  const unwrap = <T>(reply: AssetReply<T>): T => {
    if (!reply.ok) throw new ModelError(reply.message)
    return reply.value
  }

  const open = async ({ id, name, format }: Asset): Promise<Model | null> => {
    keep(id, { status: 'loading' })
    try {
      const model = await loadModel(name, format, unwrap(await window.jay.assets.read(id)))
      keep(id, { status: 'ready', model })
      return model
    } catch (error) {
      keep(id, { status: 'failed', message: messageOf(error) })
      return null
    }
  }

  const take = async (upload: AssetUpload): Promise<string> => {
    const receipt = unwrap(await window.jay.assets.add(upload))
    if (receipt.known) {
      // It may have been deleted and is back now.
      const { assets } = await window.jay.assets.list()
      set({ assets })
      return receipt.id
    }
    try {
      const model = await loadModel(upload.name, upload.format, upload.files)
      const up = upload.format === 'stl' ? 'z' : 'y'
      const { x, y, z } = model.box.max.clone().sub(model.box.min)
      const asset = unwrap(
        await window.jay.assets.finish({
          id: receipt.id,
          stats: {
            size: [x, y, z],
            triangles: model.triangles,
            parts: model.parts.filter(({ mesh }) => mesh !== null).length,
            textures: model.textures
          },
          warnings: model.warnings,
          preview: await takePreview(model, up)
        })
      )
      keep(asset.id, { status: 'ready', model })
      set({ assets: [asset, ...get().assets] })
      return asset.id
    } catch (error) {
      await window.jay.assets.remove(receipt.id)
      throw error
    }
  }

  return {
    assets: [],
    folders: [],
    opened: {},
    progress: null,
    problems: [],

    hydrate: ({ assets, folders }) => set({ assets, folders }),
    dismissProblems: () => set({ problems: [] }),

    importFiles: async (all, place) => {
      if (all.length === 0 || get().progress) return
      set({ progress: 'Reading files', problems: [] })
      try {
        const steps = all.filter(({ path }) => STEP_FILES.includes(extensionOf(path)))
        const files = all.filter((entry) => !steps.includes(entry))
        const { uploads, problems } = files.length > 0 ? await gather(files) : { uploads: [], problems: [] }
        for (const { path, file } of steps) {
          const name = path.split('/').at(-1) ?? path
          set({ progress: `FreeCAD is reading ${name}` })
          const message = file.size > CAD_LIMITS.step ? `STEP files can be up to ${CAD_LIMITS.step / 1024 / 1024} MB.` : await useCad.getState().importStep(name, new Uint8Array(await file.arrayBuffer()))
          if (message) problems.push({ file: name, message })
          // STEP files hold exact bodies, so they open as a design that can be changed.
          else useUi.getState().go('cad')
        }
        for (const [index, upload] of uploads.entries()) {
          set({ progress: `Importing ${upload.name}${uploads.length > 1 ? `, ${index + 1} of ${uploads.length}` : ''}` })
          await breathe()
          try {
            const id = await take(upload)
            // A spot was meant for one model. Several look for their own.
            if (place) await get().addToScene(id, uploads.length === 1 ? place.at : undefined)
          } catch (error) {
            problems.push({ file: upload.files[0]?.path ?? upload.name, message: messageOf(error) })
          }
        }
        set({ problems })
      } catch (error) {
        console.error('Import failed', error)
        set({ problems: [{ file: 'These files', message: 'They couldn’t be read.' }] })
      } finally {
        set({ progress: null })
      }
    },

    ensure: (id) => {
      const now = get().opened[id]
      if (now?.status === 'ready') {
        asked.set(id, Date.now())
        return Promise.resolve(now.model)
      }
      const running = waiting.get(id)
      if (running) return running
      const asset = get().assets.find((entry) => entry.id === id)
      if (!asset) {
        if (now?.status !== 'failed') keep(id, { status: 'failed', message: 'This model isn’t in the library any more.' })
        return Promise.resolve(null)
      }
      const work = open(asset).finally(() => waiting.delete(id))
      waiting.set(id, work)
      return work
    },

    addToScene: async (id, at) => {
      const model = await get().ensure(id)
      const asset = get().assets.find((entry) => entry.id === id)
      if (!model || !asset) return false
      const studio = useStudio.getState()
      studio.insert(objectsFor(asset, model, at ?? spotBeside(studio.objects, asset)))
      const [root] = useStudio.getState().selectedIds
      if (root) reveal([root])
      return true
    },

    placeDesign: async ({ id, name }, glb) => {
      const older = get().assets.filter(({ made }) => made?.by === 'cad' && made.design === id)
      const assetId = await take({ name, format: 'glb', files: [{ path: 'design.glb', bytes: glb }], made: { by: 'cad', design: id } })
      const { objects } = useStudio.getState()
      const places = placesOf(objects, older.map((asset) => asset.id).filter((entry) => entry !== assetId))
      const asset = get().assets.find((entry) => entry.id === assetId)
      const model = await get().ensure(assetId)
      if (!asset || !model) return false
      if (places.length === 0) {
        const there = placesOf(objects, [assetId]).map((place) => place.root.id)
        if (there.length === 0) return get().addToScene(assetId)
        useStudio.getState().selectMany(there)
        return true
      }
      const middleOf = ({ box }: Model): Vector3 => box.getCenter(new Vector3()).multiplyScalar(UNITS.m)
      const swaps: Parameters<ReturnType<typeof useStudio.getState>['replace']>[0] = []
      for (const { root, asset: old } of places) {
        const before = await get().ensure(old)
        const [first, ...parts] = objectsFor(asset, model, [0, 0])
        if (!first) continue
        // The design's own origin stays where it is, however much the model around it has grown.
        const shift = before ? middleOf(model).sub(middleOf(before)) : new Vector3()
        const place = worldMatrix(objects, root.id).multiply(new Matrix4().makeTranslation(shift))
        swaps.push({ ids: [root.id], made: [{ ...first, ...transformOf(place), name: root.name }, ...parts] })
      }
      useStudio.getState().replace(swaps)
      const kept = usedAssets()
      for (const { id: old } of older) if (old !== assetId && !kept.has(old)) await get().remove(old)
      return true
    },

    placeEdited: async (ids, name, stl) => {
      const { objects } = useStudio.getState()
      const first = withContents(objects, ids).find(({ kind }) => kind !== 'group' && kind !== 'lamp')
      const id = await take({ name, format: 'stl', files: [{ path: 'model.stl', bytes: stl }], made: { by: 'blender' } })
      const asset = get().assets.find((entry) => entry.id === id)
      const model = await get().ensure(id)
      const [made, ...parts] = asset && model ? objectsFor(asset, model, [0, 0]) : []
      if (!made || !model || !first) return
      const middle = model.box.getCenter(new Vector3())
      const { color, opacity, roughness, metalness, wireframe } = first
      const look = { color, opacity, roughness, metalness, wireframe }
      // From the file's Z up to the workspace's Y up.
      useStudio.getState().replace([{ ids, made: [{ ...made, ...look, name, position: [middle.x, middle.z, -middle.y] }, ...parts] }])
    },

    change: async (change) => {
      get().hydrate(await window.jay.assets.change(change))
      if (!change.up) return
      const model = await get().ensure(change.id)
      if (model) get().hydrate(await window.jay.assets.change({ id: change.id, preview: await takePreview(model, change.up) }))
    },
    setFolders: async (folders) => get().hydrate(await window.jay.assets.setFolders(folders)),
    renameFolder: async (from, to) => {
      const { folders, assets } = get()
      if (!to || folders.includes(to)) return
      const inside = assets.filter(({ folder }) => folder === from)
      await window.jay.assets.setFolders(folders.flatMap((name) => (name === from ? [from, to] : [name])))
      for (const { id } of inside) await window.jay.assets.change({ id, folder: to })
      await get().setFolders(folders.map((name) => (name === from ? to : name)))
    },

    remove: async (id) => {
      get().hydrate(await window.jay.assets.remove(id))
      close([id])
    }
  }
})

interface DesignPlace {
  root: SceneObject
  asset: string
}

/** Where models of these assets are in the workspace: their body, or the group around their parts. */
function placesOf(objects: SceneObject[], assets: string[]): DesignPlace[] {
  const found = new Map<string, DesignPlace>()
  for (const object of objects) {
    const asset = object.source?.asset
    if (!asset || !assets.includes(asset)) continue
    const parts = useAssets.getState().assets.find(({ id }) => id === asset)?.stats.parts ?? 1
    const root = parts > 1 ? objects.find(({ id, kind }) => id === object.parentId && kind === 'group') : object
    if (root) found.set(root.id, { root, asset })
  }
  return [...found.values()]
}

/** Whether the workspace shows an older or the current model of a design. */
export const showsDesign = (objects: SceneObject[], assets: Asset[], design: string): boolean =>
  placesOf(objects, assets.filter(({ made }) => made?.by === 'cad' && made.design === design).map(({ id }) => id)).length > 0

/** Models some project shows, or that undoing would bring back. */
function usedAssets(): Set<string> {
  const { past, future, objects } = useStudio.getState()
  return assetsIn([...past, ...future, { objects }, ...useProjects.getState().projects])
}

const assetsIn = (scenes: { objects: SceneObject[] }[]): Set<string> =>
  new Set(scenes.flatMap(({ objects }) => objects.flatMap(({ source }) => (source ? [source.asset] : []))))

/** Hides what was deleted, unless an older version that is open again shows it. */
export function shownAssets(assets: Asset[]): Asset[] {
  if (!assets.some(({ retired }) => retired)) return assets
  const used = usedAssets()
  return assets.filter(({ id, retired }) => !retired || used.has(id))
}

/** Projects that show a model, by name. Deleting it would leave holes in them. */
export const projectsUsing = (id: string): string[] =>
  useProjects
    .getState()
    .projects.filter(({ objects }) => objects.some(({ source }) => source?.asset === id))
    .map(({ name }) => name)

export interface Body {
  geometry: BufferGeometry
  material: MeshStandardMaterial
}

/** What a mesh in the workspace looks like. Null until its model is open. */
export function bodyOf({ asset, mesh, scale, up }: MeshSource): Body | null {
  const opened = useAssets.getState().opened[asset]
  const body = opened?.status === 'ready' ? opened.model.meshes[mesh] : undefined
  if (!body) return null
  const key = `${asset} ${mesh} ${scale} ${up}`
  const geometry = baked.get(key) ?? bake(body.geometry, { scale, up })
  baked.set(key, geometry)
  return { geometry, material: body.material }
}
