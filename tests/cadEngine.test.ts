import { describe, expect, it } from 'vitest'
import type { EdgeSet, Profile } from '@shared/cad'
import { combine } from '../src/main/cad/boolean'
import { volumeOf } from '../src/main/cad/facts'
import { block, outlineOf, prism, sides, turned } from '../src/main/cad/shapes'
import { roundEdges } from '../src/main/cad/rounding'
import { skinOf } from '../src/main/cad/skin'
import { isClosed, moved, type Solid } from '../src/main/cad/solid'
import { moveOf, vec } from '../src/main/cad/vec'

const Z = vec(0, 0, 1)
const up = (profile: Profile, distance: number, from = 0): Solid => prism(outlineOf(profile), ({ u, v }) => vec(u, v, from), Z, distance)
const rod = (diameter: number, distance: number, from = 0, at: [number, number] = [0, 0]): Solid => up({ kind: 'circle', diameter, at }, distance, from)
const spindle = { origin: vec(0, 0, 0), axis: Z, start: vec(1, 0, 0) }
const PI = Math.PI

/** Volumes worked out by hand. */
function holds(solid: Solid, volume: number, digits = 5): void {
  expect(isClosed(solid)).toBe(true)
  expect(volumeOf(solid)).toBeCloseTo(volume, digits)
}

describe('bodies', () => {
  it('pushes outlines out', () => {
    holds(block(vec(0, 0, 0), vec(10, 20, 30)), 6000)
    holds(rod(10, 7), 175 * PI)
    holds(up({ kind: 'rectangle', width: 40, height: 20, corner: 4 }, 5), (800 - (4 - PI) * 16) * 5)
    holds(up({ kind: 'slot', width: 30, height: 10 }, 2), (200 + 25 * PI) * 2)
    holds(up({ kind: 'rectangle', width: 10, height: 10, corner: 5 }, 2), 50 * PI)
  })
  it('turns outlines around an axis', () => {
    holds(turned(sides([[0, 0], [5, 0], [0, 12]]), spindle), 100 * PI)
    holds(turned(sides([[5, 0], [8, 0], [8, 2], [5, 2]]), spindle, 90), (39 * PI) / 2)
    holds(turned(outlineOf({ kind: 'circle', diameter: 4, at: [10, 0] }), spindle), 2 * PI * PI * 10 * 4, 5)
    holds(turned(outlineOf({ kind: 'circle', diameter: 4, at: [10, 0] }), spindle, 100), (2 * PI * PI * 10 * 4 * 100) / 360)
  })
  it('refuses outlines that cross themselves', () => {
    const path = (points: [number, number][]) => () => outlineOf({ kind: 'path', points })
    expect(path([[0, 0], [10, 10], [10, 0], [0, 10]])).toThrow('profile-crosses')
    expect(path([[0, 0], [10, 0], [5, 0]])).toThrow('profile-crosses')
    expect(path([[0, 0], [0, 10], [10, 10], [10, 0]])()).toHaveLength(4)
  })
})

describe('joining and cutting', () => {
  const cube = block(vec(0, 0, 0), vec(10, 10, 10))
  it('works on blocks that overlap, touch or share faces', () => {
    const shifted = moved(cube, moveOf([5, 5, 5], [0, 0, 0]))
    holds(combine(cube, shifted, 'add'), 1875)
    holds(combine(cube, shifted, 'cut'), 875)
    holds(combine(cube, shifted, 'overlap'), 125)
    const beside = moved(cube, moveOf([10, 0, 0], [0, 0, 0]))
    const joined = combine(cube, beside, 'add')
    holds(joined, 2000)
    expect(joined.facets).toHaveLength(6)
    expect(joined.points).toHaveLength(8)
    expect(combine(cube, beside, 'overlap').facets).toHaveLength(0)
    holds(combine(cube, beside, 'cut'), 1000)
    expect(combine(cube, cube, 'cut').facets).toHaveLength(0)
    holds(combine(cube, cube, 'add'), 1000)
    const half = moved(cube, moveOf([10, 5, 5], [0, 0, 0]))
    holds(combine(cube, half, 'add'), 2000)
  })
  it('drills, and notices what is inside', () => {
    const plate = block(vec(-20, -10, 0), vec(20, 10, 10))
    holds(combine(plate, rod(6, 12, -1), 'cut'), 8000 - 90 * PI)
    holds(combine(plate, rod(6, 10), 'cut'), 8000 - 90 * PI)
    holds(combine(plate, rod(6, 4, 3), 'cut'), 8000 - 36 * PI)
    holds(combine(plate, rod(6, 20), 'add'), 8000 + 90 * PI)
    holds(combine(combine(plate, rod(6, 10), 'cut'), rod(6, 10), 'add'), 8000)
    holds(combine(plate, rod(20, 10), 'cut'), 8000 - 1000 * PI)
  })
  it('keeps exact volumes where round things cross', () => {
    // Two equal cylinders at a right angle share 16 r³ / 3.
    const lying = moved(rod(10, 40, -20), moveOf([0, 0, 0], [90, 0, 0]))
    holds(combine(rod(10, 40, -20), lying, 'overlap'), (16 * 125) / 3, 1)
    holds(combine(rod(10, 40, -20), moved(rod(6, 40, -20), moveOf([0, 0, 0], [90, 20, 0])), 'cut'), 1000 * PI - 300.5, -2)
  })
  it('stays closed at odd angles', () => {
    let body: Solid = cube
    for (let i = 1; i <= 25; i++) {
      const tool = moved(i % 2 ? rod(3, 30, -15) : block(vec(-1, -1, -15), vec(1, 1, 15)), moveOf([5, 5, 5], [i * 37, i * 53, i * 11]))
      const before = volumeOf(body)
      const [less, shared] = [combine(body, tool, 'cut'), combine(body, tool, 'overlap')]
      expect(isClosed(less)).toBe(true)
      expect(volumeOf(less) + volumeOf(shared)).toBeCloseTo(before, 2)
      body = i % 5 ? less : combine(body, tool, 'add')
    }
    // 75 cuts take a few seconds on a busy computer.
  }, 30_000)
})

describe('rounded and slanted edges', () => {
  const box = block(vec(0, 0, 0), vec(20, 30, 10))
  const fillet = (solid: Solid, size: number, edges: EdgeSet = 'all', near?: [number, number, number][]): Solid =>
    roundEdges(solid, { id: '', do: 'fillet', edges, size, ...(near ? { near } : {}) })
  const chamfer = (solid: Solid, size: number, edges: EdgeSet = 'all'): Solid => roundEdges(solid, { id: '', do: 'chamfer', edges, size })
  /** What a rounded right angle takes away for each millimetre. */
  const less = (r: number): number => (1 - PI / 4) * r * r
  /** How far the middle of that corner piece is from each of the two faces. */
  const middle = (r: number): number => (r * (10 - 3 * PI)) / (12 - 3 * PI)

  it('rounds the edges of a box', () => {
    holds(fillet(box, 2, 'vertical'), 6000 - 40 * less(2))
    holds(fillet(box, 3, 'picked', [[10, 0, 10]]), 6000 - 20 * less(3))
    // A box with all edges round: a smaller box, slabs on its sides, quarter rods and one ball.
    const [a, b, c, r] = [16, 26, 6, 2]
    const whole = a * b * c + 2 * r * (a * b + b * c + a * c) + PI * r * r * (a + b + c) + (4 / 3) * PI * r ** 3
    const round = fillet(box, 2)
    holds(round, whole)
    const { faces, edges } = skinOf(round)
    expect([faces.length, edges.length]).toEqual([26, 48])
  })
  it('meets like a picture frame where two edges end', () => {
    // Each side's cut gets shorter on both ends, by how far its middle is from the outside.
    holds(fillet(box, 2, 'top'), 6000 - 100 * less(2) + 8 * less(2) * middle(2), 3)
  })
  it('slants edges', () => {
    holds(chamfer(box, 2, 'vertical'), 6000 - 40 * 2)
    // Every corner: three prisms end there, and a slanted corner piece with 5/6 of a small cube is gone.
    holds(chamfer(box, 2), 6000 - 2 * 4 * (16 + 26 + 6) - 8 * (5 / 6) * 8)
  })
  it('rounds around cylinders and holes', () => {
    // Pappus: the corner piece's area times the way of its middle.
    const ring = (R: number, r: number, side: 1 | -1): number => less(r) * 2 * PI * (R - side * middle(r))
    holds(fillet(rod(20, 10), 2, 'top'), 1000 * PI - ring(10, 2, 1), 5)
    holds(chamfer(rod(20, 10), 2, 'top'), 1000 * PI - 2 * 2 * PI * (10 - 2 / 3), 5)
    const plate = combine(block(vec(-20, -20, 0), vec(20, 20, 5)), rod(10, 5), 'cut')
    holds(fillet(plate, 1, 'picked', [[5, 0, 5]]), 8000 - 125 * PI - ring(5, 1, -1), 5)
    const boss = combine(block(vec(-20, -20, 0), vec(20, 20, 5)), rod(10, 15), 'add')
    holds(fillet(boss, 2, 'picked', [[5, 0, 5]]), 8000 + 250 * PI + ring(5, 2, -1), 5)
  })
  it('follows smooth outlines and inner corners', () => {
    const plate = up({ kind: 'rectangle', width: 40, height: 20, corner: 5 }, 6)
    const straight = 2 * (30 + 10) * less(2)
    const ring = less(2) * 2 * PI * (5 - middle(2))
    const whole = (800 - (4 - PI) * 25) * 6
    holds(fillet(plate, 2, 'top'), whole - straight - ring, 5)
    holds(fillet(plate, 2, 'picked', [[0, 10, 6]]), whole - straight - ring, 5)
    holds(fillet(plate, 2), whole - 2 * (straight + ring), 5)
    // An angle bracket has an inner edge among its outer ones.
    const bracket = up({ kind: 'path', points: [[0, 0], [30, 0], [30, 8], [8, 8], [8, 30], [0, 30]] }, 10)
    holds(fillet(bracket, 2, 'vertical'), 4160 - 5 * 10 * less(2) + 10 * less(2))
    const all = fillet(bracket, 2)
    expect(isClosed(all)).toBe(true)
    expect(volumeOf(all)).toBeLessThan(4160 - 220 * less(2))
    // A block on a plate, rounded all around where it stands.
    const block_ = combine(block(vec(-20, -20, 0), vec(20, 20, 5)), block(vec(-5, -5, 5), vec(5, 5, 15)), 'add')
    expect(isClosed(fillet(block_, 1))).toBe(true)
  })
  it('rounds edges that end in slots and on cylinders', () => {
    const slotted = combine(rod(20, 10), block(vec(-2, -20, 5), vec(2, 20, 12)), 'cut')
    expect(isClosed(fillet(slotted, 1, 'top'))).toBe(true)
    const half = combine(rod(20, 10), block(vec(-20, -20, -1), vec(0, 20, 12)), 'cut')
    expect(isClosed(fillet(half, 1.5))).toBe(true)
  })
  it('refuses what doesn’t fit', () => {
    expect(() => fillet(box, 6)).toThrow('size-too-large')
    expect(() => fillet(box, 12, 'top')).toThrow('size-too-large')
    expect(() => fillet(box, 1, 'picked', [[10, 15, 5]])).toThrow('edge-gone')
    expect(() => fillet(rod(20, 10), 11, 'top')).toThrow('size-too-large')
  })
})
