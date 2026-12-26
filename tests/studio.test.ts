import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_LIGHT, DEFAULT_MATERIAL, SHAPE_KINDS, type Project, type SceneObject } from '@shared/scene'
import { PARSERS } from '../src/main/services/collections'
import { exportModel, measure } from '@/features/forge/export'
import { SHAPE_INFO, geometryFor } from '@/features/stage/objects'
import { clickTarget, middleOf } from '@/features/stage/tree'
import { useStudio } from '@/stores/studio'

const studio = (): ReturnType<typeof useStudio.getState> => useStudio.getState()

beforeEach(() => studio().open({ objects: [], light: DEFAULT_LIGHT }))

describe('studio', () => {
  it('undoes and redoes, and a new edit clears redo', () => {
    studio().add('box')
    studio().add('gear')
    studio().undo()
    expect(studio().objects).toHaveLength(1)
    expect(studio().selectedIds).toEqual([])
    studio().redo()
    expect(studio().objects).toHaveLength(2)
    studio().undo()
    studio().add('cone')
    expect(studio().future).toEqual([])
  })

  it('gives new objects their own spot and name', () => {
    studio().add('box')
    studio().add('box')
    const [first, second] = studio().objects
    expect(second?.position).not.toEqual(first?.position)
    expect(second?.name).toBe('Box 2')
  })
})

describe('selection and hierarchy', () => {
  const byName = (name: string): SceneObject => {
    const found = studio().objects.find((object) => object.name === name)
    if (!found) throw new Error(`No ${name}`)
    return found
  }
  const place = (name: string): number[] =>
    middleOf(studio().objects, [byName(name).id]).toArray().map((value) => Math.round(value * 100) / 100)
  const twoBoxes = (): void => {
    studio().add('box', [0, 0])
    studio().add('box', [40, 0])
    studio().selectAll()
  }

  it('groups without moving anything, and undoes it in one step', () => {
    twoBoxes()
    studio().group()
    expect(byName('Box 1').parentId).toBe(byName('Group 1').id)
    expect(studio().selectedIds).toEqual([byName('Group 1').id])
    expect(place('Group 1')).toEqual([20, 10, 0])
    expect(place('Box 2')).toEqual([40, 10, 0])
    studio().undo()
    expect(studio().objects.map(({ parentId }) => parentId)).toEqual([null, null])
  })

  it('moves the contents along, and leaves them there when the group is dissolved', () => {
    twoBoxes()
    studio().group()
    studio().update(byName('Group 1').id, { position: [20, 10, 50], rotation: [0, Math.PI / 2, 0] })
    expect(place('Box 2')).toEqual([20, 10, 30])
    studio().ungroup()
    expect(studio().objects).toHaveLength(2)
    expect(place('Box 2')).toEqual([20, 10, 30])
    expect(byName('Box 2').rotation[1]).toBeCloseTo(Math.PI / 2)
    expect(studio().selectedIds).toHaveLength(2)
  })

  it('makes a group inside a group', () => {
    twoBoxes()
    studio().group()
    studio().select(byName('Box 1').id)
    studio().group()
    expect(byName('Group 2').parentId).toBe(byName('Group 1').id)
    expect(place('Box 1')).toEqual([0, 10, 0])
  })

  it('never attaches an object to itself, its contents or a lamp', () => {
    twoBoxes()
    studio().add('lamp')
    const [first, second, lamp] = ['Box 1', 'Box 2', 'Lamp 1'].map((name) => byName(name).id)
    if (!first || !second || !lamp) return expect.fail()
    studio().attach([second], first)
    const before = studio()
    studio().attach([first], second)
    studio().attach([first], first)
    studio().attach([first], lamp)
    expect(studio().objects).toBe(before.objects)
    expect(studio().past).toBe(before.past)
  })

  it('duplicates and deletes with everything inside', () => {
    twoBoxes()
    studio().group()
    studio().duplicate()
    expect(studio().objects).toHaveLength(6)
    expect(byName('Box 3').parentId).toBe(byName('Group 2').id)
    expect(place('Box 3')).toEqual([20, 10, 20])
    expect(new Set(studio().objects.map(({ id }) => id)).size).toBe(6)
    studio().remove()
    expect(studio().objects).toHaveLength(3)
  })

  it('picks the outermost group on a click', () => {
    twoBoxes()
    studio().group()
    expect(clickTarget(studio().objects, byName('Box 1').id)).toBe(byName('Group 1').id)
    studio().ungroup()
    expect(clickTarget(studio().objects, byName('Box 1').id)).toBe(byName('Box 1').id)
  })

  it('paints everything inside, and a dragged slider is one step to undo', () => {
    twoBoxes()
    studio().add('lamp')
    studio().selectAll()
    studio().group()
    const steps = studio().past.length
    for (const opacity of [0.8, 0.6, 0.4]) studio().paint({ opacity })
    expect(studio().past).toHaveLength(steps + 1)
    expect(['Box 1', 'Box 2', 'Lamp 1'].map((name) => byName(name).opacity)).toEqual([0.4, 0.4, 1])
    studio().paint({ wireframe: true })
    studio().undo()
    studio().undo()
    expect(byName('Box 1')).toMatchObject({ opacity: 1, wireframe: false })
  })

  it('keeps typed values apart, however quickly they follow', () => {
    studio().add('box')
    const { id } = byName('Box 1')
    studio().update(id, { scale: [2, 1, 1] })
    studio().update(id, { scale: [3, 1, 1] })
    studio().undo()
    expect(byName('Box 1').scale).toEqual([2, 1, 1])
  })

  it('undoes the light too', () => {
    studio().setLight({ sun: 0.1 })
    studio().add('box')
    studio().undo()
    expect(studio().light.sun).toBe(0.1)
    studio().undo()
    expect(studio().light).toEqual(DEFAULT_LIGHT)
  })
})

describe('saved projects', () => {
  const old = { id: 'a', kind: 'box', name: 'Box 1', color: '#38e1ff', position: [0, 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
  const load = (objects: unknown[], light?: unknown): Project => {
    const project = PARSERS.projects({ id: 'p', name: 'P', updatedAt: 1, objects, light })
    if (!project) throw new Error('dropped')
    return project
  }

  it('opens projects from before materials, light and groups', () => {
    const project = load([old])
    expect(project.light).toEqual(DEFAULT_LIGHT)
    expect(project.objects).toEqual([{ ...old, ...DEFAULT_MATERIAL, parentId: null, brightness: 0.5 }])
  })

  it('keeps a new project exactly', () => {
    for (const kind of [...SHAPE_KINDS, 'lamp', 'group'] as const) studio().add(kind)
    studio().selectAll()
    studio().group()
    studio().paint({ opacity: 0.4, wireframe: true })
    studio().setLight({ shadows: false, direction: 120 })
    const { objects, light } = studio()
    expect(load(objects, light)).toMatchObject({ objects, light })
  })

  it('repairs a broken hierarchy and strange values', () => {
    const { objects } = load([
      { ...old, parentId: 'b', opacity: 7 },
      { ...old, id: 'b', parentId: 'a', roughness: 'x' },
      { ...old, id: 'c', parentId: 'gone' },
      { ...old, id: 'c' }
    ])
    expect(objects.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
    expect(objects.filter(({ parentId }) => parentId === null)).toHaveLength(2)
    expect(objects[0]?.opacity).toBe(1)
    expect(objects[1]?.roughness).toBe(DEFAULT_MATERIAL.roughness)
  })
})

describe('objects', () => {
  it.each(SHAPE_KINDS)('%s rests on the grid', (kind) => {
    const geometry = geometryFor(kind)
    geometry.computeBoundingBox()
    expect(-(geometry.boundingBox?.min.y ?? 0)).toBeCloseTo(SHAPE_INFO[kind].restHeight, 1)
  })
})

describe('export', () => {
  it('measures the model', () => {
    studio().add('box', [0, 0])
    studio().add('box', [30, 0])
    const { size, triangles } = measure(studio().objects)
    expect(size.map(Math.round)).toEqual([50, 20, 20])
    expect(triangles).toBe(24)
  })

  it('leaves out lamps and follows the hierarchy', () => {
    studio().add('box', [0, 0])
    studio().add('box', [30, 0])
    studio().selectAll()
    studio().group()
    const [group] = studio().selectedIds
    if (group) studio().update(group, { scale: [2, 1, 1] })
    studio().add('lamp', [500, 500])
    const { size, shapes } = measure(studio().objects)
    expect(size.map(Math.round)).toEqual([100, 20, 20])
    expect(shapes).toBe(2)
  })

  it('writes a Z-up binary STL', async () => {
    studio().add('box', [0, 0])
    const blob = await exportModel(studio().objects, 'stl')
    const view = new DataView(await blob.arrayBuffer())
    expect(view.getUint32(80, true)).toBe(12)
    const heights = Array.from({ length: 36 }, (_, corner) =>
      view.getFloat32(84 + Math.floor(corner / 3) * 50 + 12 + (corner % 3) * 12 + 8, true)
    )
    expect(Math.min(...heights)).toBeCloseTo(0)
    expect(Math.max(...heights)).toBeCloseTo(20)
  })
})
