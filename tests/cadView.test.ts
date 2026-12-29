import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CadBody, CadEdge, CadFace, DrawnView } from '../src/shared/cad'
import { DEFAULT_LIGHT } from '../src/shared/scene'
import { parseAsset } from '../src/main/assets/parse'
import { newFeature, newProfile, pointsOnCircle, pointsOnCorners, readPoints, writePoints } from '../src/renderer/src/lib/cad/features'
import { beforeFeature, bringTogether, explodeParts, scaleShifts, toPart, type Picked } from '../src/renderer/src/lib/cad/place'
import { loadModel } from '../src/renderer/src/lib/models/load'
import { objectsFor } from '../src/renderer/src/lib/models/place'
import { edgePoints, faceGeometry, glbOf } from '../src/renderer/src/lib/cad/shape'
import { cutLine, layOut, pathOf, scaleName } from '../src/renderer/src/lib/cad/sheet'
import { stlOf, toBlender } from '../src/renderer/src/features/stage/meshTools'
import { useStudio } from '../src/renderer/src/stores/studio'

const face = (part: string, facts: Partial<CadFace>): Picked => ({ part, kind: 'face', index: 0, facts: { kind: 'plane', area: 1, middle: [0, 0, 0], corners: 3, ...facts } })
const edge = (part: string, facts: Partial<CadEdge>): Picked => ({ part, kind: 'edge', index: 0, facts: { kind: 'circle', length: 1, middle: [0, 0, 0], points: 2, ...facts } })
const near = (value: unknown, expected: number[]): void => {
  expect(Array.isArray(value)).toBe(true)
  for (const [index, number] of expected.entries()) expect((value as number[])[index]).toBeCloseTo(number, 6)
}

describe('placing parts', () => {
  it('brings flat faces into one plane without moving sideways', () => {
    near(bringTogether(face('a', { direction: [0, 0, 1], middle: [5, 5, 10] }), face('b', { direction: [0, 0, -1], middle: [50, 0, 32] })), [0, 0, -22])
  })

  it('puts a shaft into its hole and keeps how deep it sits', () => {
    const hole = face('a', { kind: 'cylinder', direction: [0, 0, 1], center: [10, 20, 0] })
    near(bringTogether(hole, face('b', { kind: 'cylinder', direction: [0, 0, -1], center: [1, 2, 7] })), [9, 18, 0])
    near(bringTogether(edge('a', { direction: [0, 0, 1], center: [10, 20, 0] }), edge('b', { direction: [0, 0, 1], center: [1, 2, 7] })), [9, 18, -7])
  })

  it('explains what does not fit together', () => {
    const top = face('a', { direction: [0, 0, 1] })
    expect(bringTogether(top, face('a', { direction: [0, 0, 1] }))).toMatch(/two different parts/)
    expect(bringTogether(top, face('b', { direction: [1, 0, 0] }))).toMatch(/different directions/)
    expect(bringTogether(top, edge('b', { direction: [0, 0, 1], center: [0, 0, 0] }))).toMatch(/two flat faces/)
  })

  it('sees a place from a moved and turned part', () => {
    near(toPart({ position: [10, 0, 0], rotation: [0, 0, 90] }, [10, 5, 3]), [5, 0, 3])
    // Around X first, then Z.
    near(toPart({ position: [0, 0, 0], rotation: [90, 0, 90] }, [0, 0, 1]), [0, 1, 0])
  })

  it('pulls stacked parts apart upwards, and leaves a single part alone', () => {
    const shifts = explodeParts([
      { id: 'plate', min: [-20, -20, 0], max: [20, 20, 5] },
      { id: 'pin', min: [-5, -5, 5], max: [5, 5, 25] }
    ])
    const gap = (shifts['pin']?.[2] ?? 0) - (shifts['plate']?.[2] ?? 0)
    expect(gap).toBeGreaterThan(1)
    expect(scaleShifts(shifts, 0)['pin']?.map(Math.abs)).toEqual([0, 0, 0])
    expect(explodeParts([{ id: 'plate', min: [0, 0, 0], max: [1, 1, 1] }])).toEqual({})
  })
})

describe('typed points', () => {
  it('reads what it writes', () => {
    const points: [number, number][] = [[0, 0], [12.5, -3], [4, 8]]
    expect(readPoints(writePoints(points))).toEqual(points)
  })

  it.each(['', '1', '1, 2, 3', 'a, b', '1, 2\nnonsense', '1, Infinity'])('refuses %j', (text) => {
    expect(readPoints(text)).toBeNull()
  })

  it('places patterns around a point', () => {
    const circle = pointsOnCircle(4, 20, [5, 5])
    expect(circle).toHaveLength(4)
    for (const [x, y] of circle) expect(Math.hypot(x - 5, y - 5)).toBeCloseTo(10, 2)
    expect(new Set(pointsOnCorners(60, 30, [0, 0]).map((point) => point.join()))).toEqual(new Set(['-30,-15', '30,-15', '30,15', '-30,15']))
  })

  it('goes back to before a feature', () => {
    const features = ['a', 'b', 'c'].map((id) => ({ id, do: 'extrude' as const, mode: 'add' as const, plane: 'top' as const, distance: 1, profile: newProfile('circle') }))
    const part = { id: 'p', name: 'P', color: 'red', position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], shown: true, features }
    const design = { id: 'd', name: 'D', updatedAt: 1, parts: [part] }
    expect(beforeFeature(design, 'b').parts[0]?.features.map(({ id }) => id)).toEqual(['a'])
    expect(beforeFeature(design, null)).toEqual(design)
  })

  it('has nothing to combine with when there is one part', () => {
    const part = { id: 'a', name: 'A', color: 'red', position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], shown: true, features: [] }
    expect(newFeature('combine', part, undefined, [])).toBeNull()
    expect(newProfile('circle')).toMatchObject({ kind: 'circle' })
  })
})

describe('bodies', () => {
  const body: CadBody = {
    id: 'a', solids: 1, volume: 1, area: 1, center: [0, 0, 0], min: [0, 0, 0], max: [9, 1, 0],
    points: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 9, 9, 9]),
    normals: new Float32Array(12),
    corners: new Uint32Array([0, 1, 2, 1, 2, 3]),
    lines: new Float32Array([0, 0, 0, 1, 0, 0, 5, 5, 5, 6, 6, 6, 7, 7, 7]),
    faces: [{ kind: 'plane', area: 1, middle: [0, 0, 0], corners: 3 }, { kind: 'plane', area: 1, middle: [0, 0, 0], corners: 3 }],
    edges: [{ kind: 'line', length: 1, middle: [0, 0, 0], points: 2 }, { kind: 'other', length: 1, middle: [0, 0, 0], points: 3 }]
  }

  it('finds the triangles of one face and the line of one edge', () => {
    const second = faceGeometry(body, 1)
    second.computeBoundingBox()
    expect(second.boundingBox?.max.toArray()).toEqual([9, 9, 9])
    expect([...edgePoints(body, 0)]).toEqual([0, 0, 0, 1, 0, 0])
    expect([...edgePoints(body, 1)]).toEqual([5, 5, 5, 6, 6, 6, 7, 7, 7])
  })
})

describe('on the way to the workspace', () => {
  it('arrives unturned, in real size and standing on its bottom', async () => {
    // The exporter reads its own data the way a browser does.
    vi.stubGlobal('FileReader', class {
      result: ArrayBuffer | null = null
      onloadend: (() => void) | null = null
      readAsArrayBuffer(blob: Blob): void {
        void blob.arrayBuffer().then((data) => {
          this.result = data
          this.onloadend?.()
        })
      }
    })
    const points = new Float32Array([0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0, 25])
    const body: CadBody = {
      id: 'p', solids: 1, volume: 1, area: 1, center: [0, 0, 0], min: [0, 0, 0], max: [10, 20, 25], points: points.slice(), normals: new Float32Array(12).fill(0.57735),
      corners: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), lines: new Float32Array(), faces: [], edges: []
    }
    const glb = await glbOf([{ id: 'p', name: 'Part', color: '#ffffff', position: [0, 0, 0], rotation: [0, 0, 0], shown: true, features: [] }], [body])
    vi.unstubAllGlobals()
    // The view on screen draws the same points.
    expect(body.points).toEqual(points)
    const model = await loadModel('Part', 'glb', [{ path: 'part.glb', bytes: glb }])
    const [made, ...rest] = objectsFor(
      {
        id: 'a', name: 'Part', format: 'glb', folder: '', addedAt: 0, files: [], unit: 'm', up: 'y', warnings: [], preview: '',
        stats: { size: [1, 1, 1], triangles: 4, parts: 1, textures: 0 }, made: { by: 'cad', design: 'd' }
      },
      model, [0, 0]
    )
    expect(rest).toEqual([])
    near(made?.rotation, [0, 0, 0])
    near(made?.scale, [1, 1, 1])
    expect(made?.position[1]).toBeCloseTo(12.5, 3)
  })
})

describe('the drawing', () => {
  const view = (name: DrawnView['name'], width: number, height: number, circles: DrawnView['circles'] = []): DrawnView => ({
    name, visible: [[[-width / 2, 0], [width / 2, 0]]], hidden: [], hatched: [], circles, min: [-width / 2, 0], max: [width / 2, height]
  })
  const views = [
    view('front', 80, 40),
    view('top', 80, 50, [{ at: [-30, 10], radius: 3 }, { at: [-30, 10], radius: 3 }, { at: [30, 40], radius: 3 }]),
    view('right', 50, 40), view('iso', 90, 70), view('section', 80, 40)
  ]

  it.each([['A4', 'third'], ['A4', 'first'], ['A3', 'third'], ['A3', 'first']] as const)('fits %s in %s angle without overlaps', (paper, angle) => {
    const { placed, width, title } = layOut(views, paper, angle)
    for (const [index, a] of placed.entries()) {
      expect(a.left).toBeGreaterThan(10)
      expect(a.left + a.width).toBeLessThan(width - 10)
      expect(a.top + a.height).toBeLessThan(title.top)
      for (const b of placed.slice(index + 1)) {
        expect(a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top).toBe(true)
      }
    }
  })

  it('puts the top view above the front view in third angle, below it in first angle', () => {
    for (const [angle, above] of [['third', true], ['first', false]] as const) {
      const { placed } = layOut(views, 'A4', angle)
      const [front, top] = ['front', 'top'].map((name) => placed.find((entry) => entry.name === name))
      expect((top?.top ?? 0) < (front?.top ?? 0)).toBe(above)
      expect(top?.left).toBeCloseTo(front?.left ?? -1)
    }
  })

  it('draws to scale and counts a hole once', () => {
    const { placed, scale } = layOut(views, 'A4', 'third')
    const top = placed.find(({ name }) => name === 'top')
    expect(top?.width).toBeCloseTo(80 * scale)
    expect(top?.circles).toEqual([{ radius: 3, count: 2, at: [30, 40] }])
    expect(top && pathOf(top, [[[0, 0], [10, 0]]])).toMatch(/^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/)
    expect([scaleName(2), scaleName(1 / 5)]).toEqual(['2 : 1', '1 : 5'])
    expect(cutLine(placed, { axis: 'y', at: 5, flip: true })?.view.name).toBe('top')
    expect(cutLine(placed, { axis: 'z', at: 5, flip: false })?.view.name).toBe('front')
  })
})

describe('meshes for Blender', () => {
  beforeEach(() => useStudio.getState().open({ objects: [], light: DEFAULT_LIGHT }))

  const boxOf = (stl: Uint8Array): { min: number[]; max: number[]; volume: number } => {
    const view = new DataView(stl.buffer)
    const [min, max] = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]]
    let volume = 0
    for (let at = 84; at < stl.length; at += 50) {
      const [a, b, c] = [12, 24, 36].map((place) => [0, 4, 8].map((axis) => view.getFloat32(at + place + axis, true))) as [number[], number[], number[]]
      for (const point of [a, b, c]) for (const axis of [0, 1, 2]) {
        min[axis] = Math.min(min[axis] ?? 0, point[axis] ?? 0)
        max[axis] = Math.max(max[axis] ?? 0, point[axis] ?? 0)
      }
      const n = (p: number[], q: number[], i: number): number => (p[(i + 1) % 3] ?? 0) * (q[(i + 2) % 3] ?? 0) - (p[(i + 2) % 3] ?? 0) * (q[(i + 1) % 3] ?? 0)
      volume += [0, 1, 2].reduce((sum, i) => sum + (a[i] ?? 0) * n(b, c, i), 0) / 6
    }
    return { min, max, volume }
  }

  it('writes a body where it is, with Z up and the right side out, also when mirrored', () => {
    useStudio.getState().add('box')
    const [cube] = useStudio.getState().objects
    if (!cube) throw new Error('No cube')
    for (const scale of [[1, 2, 1], [-1, 2, 1]] as const) {
      useStudio.getState().move([{ id: cube.id, position: [10, 20, 30], rotation: [0, 0, 0], scale: [...scale] }])
      const { objects } = useStudio.getState()
      const stl = stlOf(objects, cube.id)
      if (!stl) throw new Error('Nothing written')
      const { min, max, volume } = boxOf(stl)
      const middle = min.map((value, axis) => (value + (max[axis] ?? 0)) / 2)
      near(middle, [10, -30, 20])
      expect((max[2] ?? 0) - (min[2] ?? 0)).toBeCloseTo(((max[0] ?? 0) - (min[0] ?? 0)) * 2)
      expect(volume).toBeGreaterThan(0)
    }
  })

  it('turns the plane of a cut along', () => {
    expect(toBlender({ do: 'slice', axis: 'y', at: 5, keep: 'below' })).toEqual({ do: 'slice', axis: 'z', at: 5, keep: 'below' })
    expect(toBlender({ do: 'slice', axis: 'z', at: 5, keep: 'below' })).toEqual({ do: 'slice', axis: 'y', at: -5, keep: 'above' })
  })

  it('replaces objects in one step to undo', () => {
    useStudio.getState().add('box')
    useStudio.getState().add('sphere')
    const before = useStudio.getState().objects
    const [cube, sphere] = before
    if (!cube || !sphere) throw new Error('Nothing added')
    const { id: _, parentId: __, ...made } = cube
    const joined = { ...made, name: 'Joined', parent: null }
    useStudio.getState().replace([{ ids: [cube.id, sphere.id], made: [joined] }])
    expect(useStudio.getState().objects.map(({ name }) => name)).toEqual(['Joined'])
    useStudio.getState().undo()
    expect(useStudio.getState().objects).toEqual(before)
  })
})

describe('where a model came from', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const asset = {
    id, name: 'Plate', format: 'glb', folder: '', addedAt: 1, files: [{ path: 'a.glb', size: 1, sha256: 'x' }], unit: 'mm', up: 'y',
    stats: { size: [1, 1, 1], triangles: 1, parts: 1, materials: 1, textures: 0 }, warnings: [], preview: ''
  }

  it('is kept with the model, and dropped when it makes no sense', () => {
    expect(parseAsset(asset)).toMatchObject({ name: 'Plate' })
    expect(parseAsset({ ...asset, made: { by: 'cad', design: id } })?.made).toEqual({ by: 'cad', design: id })
    expect(parseAsset({ ...asset, made: { by: 'blender', extra: 1 } })?.made).toEqual({ by: 'blender' })
    for (const made of [{ by: 'cad', design: '../../etc' }, { by: 'python' }, 'cad']) expect(parseAsset({ ...asset, made })).not.toHaveProperty('made')
  })
})
