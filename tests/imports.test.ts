import { Box3, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset, AssetFormat } from '@shared/assets'
import { DEFAULT_LIGHT, type SceneObject } from '@shared/scene'
import { PARSERS } from '../src/main/services/collections'
import { exportModel, measure } from '@/features/forge/export'
import { weld } from '@/features/stage/weld'
import { gather } from '@/lib/models/gather'
import { toClose } from '@/lib/models/idle'
import { loadModel } from '@/lib/models/load'
import { dress, fieldsOf } from '@/lib/models/materials'
import type { Model } from '@/lib/models/model'
import { normalise } from '@/lib/models/normalise'
import { fitFor, objectsFor, realSize } from '@/lib/models/place'
import { runStageCommand } from '@/lib/runStageCommand'
import { useAssets } from '@/stores/assets'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { boxCorners, file, gltf, mtl, obj, ply, stl } from './models'

const studio = (): ReturnType<typeof useStudio.getState> => useStudio.getState()
const sizeOf = (box: Box3): number[] => box.getSize(new Vector3()).toArray().map((value) => Math.round(value * 100) / 100)

const assetFor = (model: Model, more: Partial<Asset> = {}): Asset => {
  const [x = 0, y = 0, z = 0] = model.box.getSize(new Vector3()).toArray()
  return {
    id: 'a', name: 'Chair', format: 'obj', folder: '', addedAt: 0, files: [], unit: 'mm', up: 'y', warnings: [], preview: '',
    stats: { size: [x, y, z], triangles: model.triangles, parts: 1, textures: 0 }, ...more
  }
}
/** Puts a model into the library as an import would, without the files. */
const keep = (asset: Asset, model: Model): void =>
  useAssets.setState({ assets: [asset], opened: { [asset.id]: { status: 'ready', model } } })
const chair = (): Promise<Model> => loadModel('Chair', 'obj', [file('chair.obj', obj()), file('paint.mtl', mtl)])

beforeEach(() => {
  studio().open({ objects: [], light: DEFAULT_LIGHT })
  useAssets.setState({ assets: [], opened: {} })
  useUi.setState({ section: 'studio' })
})

describe('opening models', () => {
  it('reads the shape of each format', async () => {
    const files: [AssetFormat, string | Uint8Array][] = [['stl', stl([10, 20, 30])], ['ply', ply([10, 20, 30])]]
    for (const [format, content] of files) {
      const model = await loadModel('Block', format, [file(`block.${format}`, content)])
      expect(sizeOf(model.box)).toEqual([10, 20, 30])
      expect(model.triangles).toBe(12)
      expect(model.parts).toMatchObject([{ parent: null, mesh: 0 }])
      const normal = new Vector3().fromBufferAttribute(model.meshes[0]?.geometry.getAttribute('normal') ?? new Float32BufferAttribute([], 3), 0)
      expect(normal.length()).toBeCloseTo(1)
    }
  })

  it('keeps the parts and materials of an OBJ model', async () => {
    const model = await chair()
    expect(model.parts.map(({ name }) => name)).toEqual(['Seat', 'Back'])
    const [seat, back] = model.meshes.map(({ material }) => fieldsOf(material))
    expect(seat).toMatchObject({ color: '#ff0000', opacity: 1 })
    expect(seat?.roughness).toBeCloseTo(0.141, 2)
    expect(back).toMatchObject({ color: '#0000ff', opacity: 0.4, metalness: 0.8, roughness: 0.2 })
  })

  it('keeps the colours of points', async () => {
    const model = await loadModel('Block', 'ply', [file('block.ply', ply([1, 1, 1]))])
    expect(model.meshes[0]?.material.vertexColors).toBe(true)
    expect(model.meshes[0]?.geometry.getAttribute('color').getX(0)).toBeCloseTo(1)
  })

  const body = (size: [number, number, number], at?: [number, number, number]): BufferGeometry =>
    new BufferGeometry().setAttribute('position', new Float32BufferAttribute(boxCorners(size, at).flat(), 3))

  it('keeps the tree, drops empty places and shares repeated bodies', () => {
    const wheel = body([1, 1, 1])
    const steel = new MeshStandardMaterial()
    const axle = new Group().add(new Mesh(wheel, steel), new Mesh(wheel, steel))
    axle.name = 'Axle'
    const car = new Group().add(axle, new Mesh(body([5, 1, 2]), steel), new Group())
    const model = normalise(new Group().add(car), 'Car')
    expect(model.meshes).toHaveLength(2)
    expect(model.parts.map(({ name, parent, mesh }) => [name, parent, mesh])).toEqual([
      ['Axle', null, null], ['Part', 0, 0], ['Part', 0, 0], ['Part', null, 1]
    ])
  })

  it('gives each material its own body', () => {
    const geometry = body([1, 1, 1])
    geometry.addGroup(0, 6, 0)
    geometry.addGroup(6, 30, 1)
    const model = normalise(new Mesh(geometry, [new MeshStandardMaterial(), new MeshStandardMaterial()]), 'Dice')
    expect(model.meshes.map(({ geometry: { attributes } }) => attributes['position']?.count)).toEqual([6, 30])
    expect(model.triangles).toBe(12)
  })

  it('joins hundreds of parts, without moving them', () => {
    const steel = new MeshStandardMaterial()
    const wall = new Group()
    for (let index = 0; index < 400; index++) {
      const brick = new Mesh(body([1, 1, 1]), steel)
      brick.position.x = index
      brick.scale.y = -1
      wall.add(brick)
    }
    const model = normalise(wall, 'Wall')
    expect(model.parts).toHaveLength(1)
    expect(sizeOf(model.box)).toEqual([400, 1, 1])
    expect(model.warnings.join()).toContain('400 parts')
  })

  it('refuses points without a valid place', () => {
    const geometry = body([1, 1, 1])
    geometry.getAttribute('position').setX(4, NaN)
    expect(() => normalise(new Mesh(geometry, new MeshStandardMaterial()), 'Broken')).toThrow('damaged')
  })
})

describe('placing models', () => {
  it('stands on the grid, whatever axis and unit the file uses', async () => {
    const model = await loadModel('Block', 'stl', [file('block.stl', stl([1, 2, 3]))])
    const asset = assetFor(model, { unit: 'cm', up: 'z' })
    expect(realSize(asset)).toEqual([10, 30, 20])
    keep(asset, model)
    await useAssets.getState().addToScene('a', [40, 0])
    const [block] = studio().objects
    expect(block).toMatchObject({ kind: 'mesh', name: 'Chair', scale: [1, 1, 1], position: [40, 15, 0] })
    expect(measure(studio().objects).size.map(Math.round)).toEqual([10, 20, 30])
  })

  it('makes what is too large or too small fit', async () => {
    const model = await chair()
    const asset = assetFor(model, { unit: 'm' })
    expect(fitFor(asset) * 30_000).toBeCloseTo(100)
    keep(asset, model)
    const [root, ...parts] = objectsFor(asset, model, [0, 0])
    expect(root).toMatchObject({ kind: 'group', parent: null })
    expect(parts.map(({ kind, parent, name }) => [kind, parent, name])).toEqual([['mesh', 0, 'Seat'], ['mesh', 0, 'Back']])
    await useAssets.getState().addToScene('a')
    expect(Math.max(...measure(studio().objects).size)).toBeCloseTo(100, 1)
  })

  it('is one step to undo, and survives being saved', async () => {
    keep(assetFor(await chair()), await chair())
    await useAssets.getState().addToScene('a')
    const { objects, light } = studio()
    expect(objects).toHaveLength(3)
    const saved: unknown = JSON.parse(JSON.stringify({ id: 'p', name: 'P', updatedAt: 1, objects, light }))
    const kept: unknown = JSON.parse(JSON.stringify(objects)) // writes -0 as 0
    expect(PARSERS.projects(saved)).toMatchObject({ objects: kept })
    studio().undo()
    expect(studio().objects).toEqual([])
  })

  it('changes the material without touching the original', async () => {
    const model = await chair()
    const original = model.meshes[0]?.material
    if (!original) throw new Error('No material')
    const painted = dress(original, { ...fieldsOf(original), color: '#00ff00', opacity: 0.5 })
    expect(fieldsOf(painted)).toMatchObject({ color: '#00ff00', opacity: 0.5 })
    expect(painted.transparent).toBe(true)
    expect(fieldsOf(original).color).toBe('#ff0000')
  })
})

describe('several models', () => {
  it('stand next to each other', async () => {
    keep(assetFor(await chair()), await chair())
    for (let count = 0; count < 3; count++) await useAssets.getState().addToScene('a')
    const roots = studio().objects.filter(({ parentId }) => parentId === null)
    expect(roots.map(({ name }) => name)).toEqual(['Chair', 'Chair 2', 'Chair 3'])
    const [a = 0, b = 0, c = 0] = roots.map(({ position }) => position[0])
    expect(Math.min(b - a, c - b)).toBeGreaterThan(30)
  })
})

describe('saving models', () => {
  it('writes every format so that it can be imported again', async () => {
    keep(assetFor(await chair()), await chair())
    await useAssets.getState().addToScene('a')
    const before = measure(studio().objects)
    const again = async (format: AssetFormat): Promise<Model> => {
      const bytes = new Uint8Array(await (await exportModel(studio().objects, format)).arrayBuffer())
      return loadModel('Again', format, [file(`again.${format}`, bytes)])
    }
    for (const format of ['stl', 'ply', 'obj'] as const) {
      const model = await again(format)
      expect(model.triangles, format).toBe(before.triangles)
      const [x = 0, y = 0, z = 0] = sizeOf(model.box)
      expect(format === 'stl' ? [x, y, z] : [x, z, y], format).toEqual(before.size.map((value) => Math.round(value * 100) / 100))
      if (format !== 'stl') expect(model.meshes[0]?.material.vertexColors, format).toBe(true)
      if (format !== 'stl') expect(model.meshes[0]?.geometry.getAttribute('color').getX(0), format).toBeCloseTo(1, 1)
    }
  })

  it('refuses to leave a missing model out silently', async () => {
    keep(assetFor(await chair()), await chair())
    await useAssets.getState().addToScene('a')
    useAssets.setState({ assets: [], opened: {} })
    await expect(exportModel(studio().objects, 'stl')).rejects.toThrow('Seat can’t be opened')
  })
})

describe('collecting dropped files', () => {
  const pick = (path: string, content: string | Uint8Array) => ({ path, file: new File([file(path, content).bytes], path.split('/').at(-1) ?? path) })

  it('puts textures and buffers with the model that uses them', async () => {
    const { uploads, problems } = await gather([
      pick('Tree/tree.gltf', gltf((json) => { json['images'] = [{ uri: 'textures/bark%201.png' }] })),
      pick('Tree/textures/bark 1.png', 'x'),
      pick('Tree/readme.txt', 'x'),
      pick('chair.obj', obj()),
      pick('paint.mtl', mtl)
    ])
    expect(problems).toEqual([])
    expect(uploads.map(({ name, files }) => [name, files.map(({ path }) => path)])).toEqual([
      ['tree', ['tree.gltf', 'textures/bark 1.png']],
      ['chair', ['chair.obj', 'paint.mtl']]
    ])
  })

  it('explains what it can’t use', async () => {
    expect((await gather([pick('a.fbx', 'x')])).problems).toEqual([{ file: 'a.fbx', message: expect.stringContaining('FBX') as string }])
    expect((await gather([pick('a.txt', 'x')])).problems[0]?.message).toContain('no 3D model')
  })
})

describe('outlines', () => {
  it('joins the corners of touching sides', () => {
    const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(boxCorners([1, 1, 1]).flat(), 3))
    const welded = weld(geometry)
    expect(welded.getAttribute('position').count).toBe(8)
    expect(welded.index?.count).toBe(36)
  })
})

describe('spoken instructions', () => {
  const find = (name: string): SceneObject => {
    const object = studio().objects.find((entry) => entry.name === name)
    if (!object) throw new Error(`No ${name}`)
    return object
  }

  it('moves, turns, resizes and paints an imported model', async () => {
    keep(assetFor(await chair()), await chair())
    expect(await runStageCommand('Jay, add the chair, please.')).toBe('Added Chair.')
    const [x, y, z] = find('Chair').position
    expect(await runStageCommand('Move it 5 centimetres to the left.')).toContain('50 mm to the left')
    expect(Math.abs(find('Chair').position[0] - x) + Math.abs(find('Chair').position[2] - z)).toBeCloseTo(50)
    await runStageCommand('Rotate the chair by ninety degrees')
    expect(Math.abs(find('Chair').rotation[1])).toBeCloseTo(Math.PI / 2)
    await runStageCommand('Make it twice as big')
    expect(find('Chair').scale[0]).toBeCloseTo(2)
    expect(await runStageCommand('Put it on the floor')).toContain('stands on the grid')
    expect(find('Chair').position[1]).toBeCloseTo(y * 2)
    await runStageCommand('Paint the seat green')
    expect([find('Seat').color, find('Back').color]).toEqual(['#4ade80', '#0000ff'])
    await runStageCommand('undo that')
    expect(find('Seat').color).toBe('#ff0000')
  })

  it('leaves everything else to the AI', async () => {
    studio().add('box')
    const { objects } = studio()
    for (const text of ['How do I move a box in Blender?', 'Delete the paragraph about cats', 'Select a good book', 'Turn off the lights', 'Add milk to my list', 'What is a cone?', 'Copy the first line']) {
      expect(await runStageCommand(text), text).toBeNull()
    }
    useUi.setState({ section: 'memory' })
    expect(await runStageCommand('Move the box up')).toBeNull()
    expect(studio().objects).toEqual(objects)
  })
})

vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run))
vi.stubGlobal('window', { jay: { assets: {} } })

describe('models nobody looks at any more', () => {
  const minute = 60_000
  const open = (id: string, triangles: number, at: number) => ({ id, triangles, at })

  it('are closed when they take too much room, the oldest first', () => {
    const all = [open('old', 1_500_000, 0), open('new', 1_000_000, 5 * minute), open('small', 1000, 4 * minute)]
    expect(toClose(all, new Set(), 10 * minute)).toEqual(['old'])
    expect(toClose(all, new Set(['old']), 10 * minute)).toEqual([])
    expect(toClose(all, new Set(), 0.5 * minute)).toEqual([])
    expect(toClose([open('big', 1_900_000, 0)], new Set(), 10 * minute)).toEqual([])
  })
})
