import { ForgeError } from './gcode'

export type Point = [number, number]

export interface Solid {
  /** Nine numbers per triangle, moved so the model starts at zero and stands on Z = 0. */
  corners: Float32Array
  size: [number, number, number]
}

const MOST_TRIANGLES = 3_000_000
const HEADER = 84

/** Reads the binary STL that the window made from the workspace. */
export function readStl(data: Uint8Array): Solid {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const count = data.length >= HEADER ? view.getUint32(80, true) : 0
  if (count === 0) throw new ForgeError('There’s nothing to make yet. Build something first.')
  if (count > MOST_TRIANGLES) throw new ForgeError('This model has more than three million triangles. Simplify it first.')
  if (data.length !== HEADER + count * 50) throw new ForgeError('The model couldn’t be read.')
  const corners = new Float32Array(count * 9)
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < count * 9; index++) {
    const value = view.getFloat32(HEADER + Math.floor(index / 9) * 50 + 12 + (index % 9) * 4, true)
    if (!Number.isFinite(value)) throw new ForgeError('The model has points that aren’t anywhere. Repair it first.')
    corners[index] = value
    min[index % 3] = Math.min(min[index % 3] ?? 0, value)
    max[index % 3] = Math.max(max[index % 3] ?? 0, value)
  }
  for (let index = 0; index < corners.length; index++) corners[index] = (corners[index] ?? 0) - (min[index % 3] ?? 0)
  const size = [0, 1, 2].map((axis) => (max[axis] ?? 0) - (min[axis] ?? 0)) as Solid['size']
  if (size.some((side) => side > 10_000)) throw new ForgeError('The model is larger than ten metres.')
  if (Math.min(size[0], size[1]) < 0.01) throw new ForgeError('The model is flat, so there is nothing to make.')
  return { corners, size }
}

export interface Section {
  /** Closed outlines. Material is on the left, so outsides run anticlockwise and holes clockwise. */
  loops: Point[][]
  /** Lines that didn’t close, because the model has gaps. */
  open: number
}

const key = (x: number, y: number): string => `${Math.round(x * 1000)},${Math.round(y * 1000)}`

/** The outline of the model where a flat cut goes through it. */
export function sectionAt({ corners }: Solid, height: number): Section {
  // Off the exact height, so no corner of the model lies in the cut and every line has two ends.
  const level = height + 1.37e-4
  const from = new Map<string, { start: Point; end: Point }[]>()
  for (let at = 0; at < corners.length; at += 9) {
    const z = [corners[at + 2] ?? 0, corners[at + 5] ?? 0, corners[at + 8] ?? 0]
    const above = z.map((value) => value > level)
    if (above[0] === above[1] && above[1] === above[2]) continue
    let start: Point | null = null
    let end: Point | null = null
    for (let side = 0; side < 3; side++) {
      const next = (side + 1) % 3
      if (above[side] === above[next]) continue
      const [za, zb] = [z[side] ?? 0, z[next] ?? 0]
      const part = (level - za) / (zb - za)
      const [a, b] = [at + side * 3, at + next * 3]
      const point: Point = [
        (corners[a] ?? 0) + ((corners[b] ?? 0) - (corners[a] ?? 0)) * part,
        (corners[a + 1] ?? 0) + ((corners[b + 1] ?? 0) - (corners[a + 1] ?? 0)) * part
      ]
      // Triangles turn anticlockwise seen from outside, so going down enters the line.
      if (above[side]) start = point
      else end = point
    }
    if (!start || !end || key(...start) === key(...end)) continue
    const name = key(...start)
    const list = from.get(name)
    if (list) list.push({ start, end })
    else from.set(name, [{ start, end }])
  }
  const loops: Point[][] = []
  let open = 0
  for (const [first, list] of from) {
    while (list.length > 0) {
      const loop: Point[] = []
      let here = first
      for (;;) {
        const piece = from.get(here)?.pop()
        if (!piece) break
        loop.push(piece.start)
        here = key(...piece.end)
        if (here === first) break
      }
      if (here === first && loop.length > 2) loops.push(straighten(loop))
      else open++
    }
  }
  return { loops: loops.filter((loop) => loop.length > 2 && Math.abs(areaOf(loop)) > 1e-3), open }
}

export const areaOf = (loop: Point[]): number =>
  loop.reduce((sum, [x, y], index) => {
    const [nx, ny] = loop[(index + 1) % loop.length] ?? [0, 0]
    return sum + (x * ny - nx * y) / 2
  }, 0)

/** Leaves out points on a straight line. Triangles split every flat side into several pieces. */
function straighten(loop: Point[]): Point[] {
  const kept: Point[] = []
  for (const [index, point] of loop.entries()) {
    const before = kept.at(-1) ?? loop[(index + loop.length - 1) % loop.length] ?? point
    const after = loop[(index + 1) % loop.length] ?? point
    const [ax, ay, bx, by] = [point[0] - before[0], point[1] - before[1], after[0] - point[0], after[1] - point[1]]
    if (Math.abs(ax * by - ay * bx) > 1e-3 * (Math.hypot(ax, ay) + Math.hypot(bx, by)) || ax * bx + ay * by < 0) kept.push(point)
  }
  return kept
}

/** Whether outlines run across each other, which happens where separate bodies overlap. */
export function overlaps(loops: Point[][]): boolean {
  const boxes = loops.map((loop) => {
    const [xs, ys] = [loop.map(([x]) => x), loop.map(([, y]) => y)]
    const most = (list: number[], pick: (a: number, b: number) => number): number => list.reduce((a, b) => pick(a, b))
    return [most(xs, Math.min), most(ys, Math.min), most(xs, Math.max), most(ys, Math.max)] as const
  })
  const side = (a: Point, b: Point, c: Point): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  let budget = 5_000_000
  for (const [i, one] of loops.entries()) {
    for (let j = i + 1; j < loops.length; j++) {
      const [a, b, other] = [boxes[i], boxes[j], loops[j]]
      if (!a || !b || !other || a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue
      budget -= one.length * other.length
      if (budget < 0) return false
      for (const [m, p] of one.entries()) {
        const q = one[(m + 1) % one.length] ?? p
        for (const [n, r] of other.entries()) {
          const s = other[(n + 1) % other.length] ?? r
          if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) return true
        }
      }
    }
  }
  return false
}
