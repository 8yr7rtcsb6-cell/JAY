import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { Point } from '../src/shared/cad'
import { stlOfBodies, threeMfOf } from '../src/renderer/src/lib/cad/printing'
import { circleFrom, cornersOf, crossesItself, gridFor, lookAt, rectangleFrom, snap, troubleWith } from '../src/renderer/src/lib/cad/sketch'

const area = (points: Point[]): number =>
  points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length] ?? [0, 0]
    return sum + (x * v - u * y) / 2
  }, 0)

describe('drawing an outline', () => {
  it('snaps to the grid, and to corners that are near', () => {
    expect(snap([3.3, 7.8], 1, [], 0.5).at).toEqual([3, 8])
    expect(snap([3.3, 7.8], 0.5, [], 0.5).at).toEqual([3.5, 8])
    const { at, guides } = snap([12.4, 7.8], 5, [[12.3, 40]], 0.5)
    expect(at).toEqual([12.3, 10])
    expect(guides).toEqual([[12.3, 40], null])
  })
  it('makes rectangles and circles with whole numbers, in any direction', () => {
    expect(rectangleFrom([10, 5], [-10, -5])).toEqual({ kind: 'rectangle', width: 20, height: 10, at: [0, 0] })
    expect(rectangleFrom([10, 5], [10, 9])).toBeNull()
    expect(circleFrom([2, 3], [5, 7])).toEqual({ kind: 'circle', diameter: 10, at: [2, 3] })
    expect(circleFrom([2, 3], [2, 3])).toBeNull()
  })
  it('turns every outline into corners that go anticlockwise', () => {
    expect(cornersOf({ kind: 'rectangle', width: 4, height: 2, at: [1, 1] })).toEqual([[-1, 0], [3, 0], [3, 2], [-1, 2]])
    expect(area(cornersOf({ kind: 'polygon', sides: 6, across: 10 }))).toBeCloseTo(50 * Math.sqrt(3), 2)
    expect(area(cornersOf({ kind: 'circle', diameter: 10 }))).toBeCloseTo(25 * Math.PI, 0)
    const slot = cornersOf({ kind: 'slot', width: 30, height: 10 })
    expect(area(slot)).toBeCloseTo(200 + 25 * Math.PI, 0)
    expect(crossesItself(slot)).toBe(false)
  })
  it('notices outlines no body can be made of', () => {
    const square: Point[] = [[0, 0], [10, 0], [10, 10], [0, 10]]
    expect(crossesItself(square)).toBe(false)
    expect(crossesItself([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(true)
    // Over a side of its own, and back the way it came.
    expect(crossesItself([[0, 0], [10, 0], [10, 10], [5, 0], [0, 10]])).toBe(true)
    expect(crossesItself([[0, 0], [10, 0], [4, 0], [4, 8]])).toBe(true)
    expect(troubleWith(square.slice(0, 2), true)).toContain('three corners')
    expect(troubleWith(square, true)).toBeNull()
    expect(troubleWith(square, false)).toContain('first corner')
  })
  it('shows all of it, with a grid that isn’t crowded', () => {
    const { middle, wide } = lookAt([[0, 0], [10, 100]], 2)
    expect(middle).toEqual([5, 50])
    expect(wide / 2).toBeGreaterThanOrEqual(100)
    for (const width of [1, 37, 120, 9000]) expect(width / gridFor(width)).toBeLessThanOrEqual(24)
    expect(gridFor(24)).toBe(1)
  })
})

describe('files for printing', () => {
  // A pyramid whose sides have corners of their own, as the engine makes them.
  const places: Point[] | number[][] = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]]
  const sides = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]
  const body = {
    id: 'p',
    points: new Float32Array(sides.flatMap((side) => side.flatMap((corner) => places[corner] ?? []))),
    corners: new Uint32Array(Array.from({ length: 12 }, (_, i) => i))
  }

  it('writes STL', () => {
    const bytes = stlOfBodies([body, body])
    const view = new DataView(bytes.buffer)
    expect([bytes.length, view.getUint32(80, true)]).toEqual([84 + 8 * 50, 8])
    expect([84, 88, 92].map((at) => view.getFloat32(at, true))).toEqual([0, 0, -1])
    expect(view.getFloat32(84 + 50 + 24, true)).toBe(10)
  })

  it('writes 3MF where neighbours share their corners', async () => {
    const bytes = Buffer.from(await threeMfOf('A & B', [{ id: 'p', name: '<Pyramid>', color: '#22d3ee' }], [body]))
    // From the list at the end back to each file, as any program opens it.
    const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    const files = new Map<string, string>()
    let at = bytes.readUInt32LE(end + 16)
    for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
      const [packed, long, start] = [bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42)]
      const name = bytes.toString('utf8', at + 46, at + 46 + long)
      expect(bytes.readUInt32LE(start)).toBe(0x04034b50)
      const text = inflateRawSync(bytes.subarray(start + 30 + long, start + 30 + long + packed)).toString('utf8')
      expect(Buffer.byteLength(text)).toBe(bytes.readUInt32LE(at + 24))
      files.set(name, text)
      at += 46 + long
    }
    expect([...files.keys()]).toEqual(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model'])
    const model = files.get('3D/3dmodel.model') ?? ''
    expect(model.match(/<vertex /g)).toHaveLength(4)
    expect(model.match(/<triangle /g)).toHaveLength(4)
    expect(model).toContain('name="&#60;Pyramid&#62;"')
    expect(model).toContain('displaycolor="#22d3ee"')
  })
})
