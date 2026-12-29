import { describe, expect, it } from 'vitest'
import type { CadBody, CadPart, Feature } from '../src/shared/cad'
import { readBodies } from '../src/main/engineering/results'
import { createEngine } from '../src/main/cad/tasks'
import { box, design, hole, step } from './cadParts'

const PI = Math.PI
const engine = createEngine()
/** One part, as the window gets it. Volumes in here were worked out by hand. */
function built(...features: Feature[]): CadBody {
  const reply = engine.run({ do: 'build', parts: design(features).parts as CadPart[], cut: null }, [], () => undefined)
  if (!reply.ok) throw new Error(`${reply.code} ${reply.detail ?? ''}`)
  const [bytes] = reply.files
  const [body] = bytes ? readBodies(reply.result, bytes) : []
  if (!body) throw new Error('Nothing was built')
  return body
}

describe('hollowing out', () => {
  it('leaves walls of one thickness', () => {
    expect(built(box(40, 20, 10), step({ do: 'hollow', thickness: 2 })).volume).toBeCloseTo(8000 - 36 * 16 * 6, 6)
    expect(built(box(40, 20, 10), step({ do: 'hollow', thickness: 2, open: 'top' })).volume).toBeCloseTo(8000 - 36 * 16 * 8, 6)
    expect(built(box(40, 20, 10), step({ do: 'hollow', thickness: 2, open: 'left' })).volume).toBeCloseTo(8000 - 38 * 16 * 6, 6)
    const cup = step({ do: 'extrude', mode: 'add', plane: 'top', distance: 30, profile: { kind: 'circle', diameter: 20 } })
    expect(built(cup, step({ do: 'hollow', thickness: 1, open: 'top' })).volume).toBeCloseTo(PI * (100 * 30 - 81 * 29), 6)
  })
  it('refuses walls that don’t fit', () => {
    expect(() => built(box(40, 20, 10), step({ do: 'hollow', thickness: 5 }))).toThrow()
  })
})

describe('mirroring and repeating', () => {
  it('adds the image, or keeps only that', () => {
    const twice = built(box(10, 10, 10), step({ do: 'mirror', axis: 'x', at: 8 }))
    expect(twice.volume).toBeCloseTo(2000, 6)
    expect([twice.min[0], twice.max[0], twice.solids]).toEqual([-5, 21, 2])
    const joined = built(box(10, 10, 10), step({ do: 'mirror', axis: 'x', at: 5 }))
    expect([joined.volume, joined.solids, joined.faces.length]).toEqual([expect.closeTo(2000, 6), 1, 6])
    const alone = built(box(10, 10, 10), step({ do: 'mirror', axis: 'z', alone: true }))
    expect([alone.volume, alone.min[2], alone.max[2]]).toEqual([expect.closeTo(1000, 6), -10, 0])
  })
  it('makes copies in a row and around an axis', () => {
    const row = built(box(10, 10, 10), step({ do: 'repeat', way: 'line', axis: 'x', count: 4, spacing: 8 }))
    expect([row.volume, row.max[0]]).toEqual([expect.closeTo(3400, 6), expect.closeTo(29, 9)])
    const pin = step({ do: 'extrude', mode: 'add', plane: 'top', distance: 5, profile: { kind: 'circle', diameter: 4, at: [20, 0] } })
    const ring = built(pin, step({ do: 'repeat', way: 'circle', axis: 'z', count: 6 }))
    expect([ring.volume, ring.solids]).toEqual([expect.closeTo(6 * 20 * PI, 5), 6])
    expect(ring.center[0]).toBeCloseTo(0, 6)
    const part = built(pin, step({ do: 'repeat', way: 'circle', axis: 'z', count: 3, angle: 180 }))
    expect(part.min[0]).toBeCloseTo(-22, 6)
  })
  it('keeps two bodies that touch only along an edge apart', () => {
    const other = step({ do: 'extrude', mode: 'add', plane: 'top', distance: 10, profile: { kind: 'rectangle', width: 10, height: 10, at: [10, 10] } })
    const both = built(box(10, 10, 10), other)
    expect([both.volume, both.faces.length, both.edges.length]).toEqual([expect.closeTo(2000, 6), 12, 24])
  })
})

describe('holes', () => {
  it('makes room for heads', () => {
    const bore = step({ do: 'hole', side: 'top', diameter: 6, points: [[0, 0]], head: 'counterbore', headDiameter: 10, headDepth: 4 })
    expect(built(box(40, 20, 10), bore).volume).toBeCloseTo(8000 - PI * (25 * 4 + 9 * 6), 6)
    const sink = step({ do: 'hole', side: 'top', diameter: 6, points: [[0, 0]], head: 'countersink', headDiameter: 10, depth: 8 })
    expect(built(box(40, 20, 10), sink).volume).toBeCloseTo(8000 - PI * ((2 / 3) * (25 + 15 + 9) + 9 * 6), 6)
  })
  it('makes many at once', () => {
    const points = Array.from({ length: 50 }, (_, i): [number, number] => [(i % 10) * 9 - 40.5, Math.floor(i / 10) * 9 - 18])
    expect(built(box(100, 50, 5), step({ do: 'hole', side: 'top', diameter: 5, points })).volume).toBeCloseTo(25_000 - 50 * PI * 6.25 * 5, 5)
  })
})

describe('plates with many holes', () => {
  const points = Array.from({ length: 36 }, (_, i): [number, number] => [(i % 6) * 9 - 22.5, Math.floor(i / 6) * 9 - 22.5])
  const plate = (count: number): Feature[] => [box(60, 60, 6), step({ do: 'hole', side: 'top', diameter: 5, points: points.slice(0, count) })]
  it('get all their edges at once', () => {
    const plain = built(...plate(36))
    const slanted = built(...plate(36), step({ do: 'chamfer', edges: 'top', size: 0.5 }))
    // Each hole loses a ring with a triangle as its section, the frame four prisms that meet at the corners.
    const ring = PI * (0.5 * (2.5 ** 2 + 2.5 * 3 + 3 ** 2) / 3 - 0.5 * 2.5 ** 2)
    const frame = 60 * 60 * 0.5 - (0.5 / 3) * (60 ** 2 + 60 * 59 + 59 ** 2)
    expect(plain.volume - slanted.volume).toBeCloseTo(36 * ring + frame, 5)
    expect(slanted.solids).toBe(1)
  })
  it('takes time for each hole, and not for each pair of them', () => {
    const timed = (count: number): number => {
      const start = performance.now()
      built(...plate(count), step({ do: 'chamfer', edges: 'top', size: 0.5 }))
      return performance.now() - start
    }
    timed(4)
    // Four times the holes. Pairs would need sixteen times as long.
    expect(timed(36)).toBeLessThan(timed(9) * 11 + 200)
  }, 30_000)
})

describe('steps that were done before', () => {
  it('aren’t done again', () => {
    const many = Array.from({ length: 60 }, (_, i): [number, number] => [(i % 10) * 9 - 40.5, Math.floor(i / 10) * 9 - 22.5])
    const plate = [box(101, 60, 5), step({ do: 'hole', side: 'top', diameter: 5.3, points: many })]
    const timed = (run: () => void): number => {
      const start = performance.now()
      run()
      return performance.now() - start
    }
    const reply = (features: Feature[]) => () => void engine.run({ do: 'measure', parts: design(features).parts, cut: null, targets: [{ part: '', kind: 'face', index: 0 }, { part: '', kind: 'face', index: 0 }] }, [], () => undefined)
    const first = timed(reply(plate))
    expect(timed(reply(plate))).toBeLessThan(first / 3)
  })
  it('are done again when another part they use changes', () => {
    const cut = (size: number): number => {
      const parts = design([box(20, 20, 10), step({ do: 'combine', mode: 'cut', part: design([], []).parts[1]?.id ?? '' })], [box(size, size, 10)]).parts
      const reply = engine.run({ do: 'build', parts, cut: null }, [], () => undefined)
      return reply.ok ? Number((reply.result['parts'] as { volume: number }[])[0]?.volume) : Number.NaN
    }
    expect([cut(4), cut(6), cut(4)]).toEqual([4000 - 160, 4000 - 360, 4000 - 160].map((volume) => expect.closeTo(volume, 6)))
  })
  it('stops when it is told to', () => {
    let calls = 0
    const reply = engine.run({ do: 'build', parts: design([box(3, 3, 3), hole]).parts, cut: null }, [], () => {
      if (++calls === 2) throw new Error('stop')
    })
    expect(reply.ok).toBe(false)
  })
})
