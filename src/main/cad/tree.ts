import { Region, viewOf } from './flat'
import type { Facet, Solid } from './solid'
import { along, boxAround, dot, NEAR, nth, touching, vec, type Box, type Vec } from './vec'

interface Branch {
  box: Box
  /** Its boxes are `order[from]` to `order[to - 1]`. */
  from: number
  to: number
  left: Branch | null
  right: Branch | null
}

/** Finds boxes near something without looking at all of them. */
export class Tree {
  private readonly root: Branch | null
  private readonly order: Uint32Array

  constructor(readonly boxes: readonly Box[]) {
    this.order = Uint32Array.from(boxes, (_, i) => i)
    this.root = boxes.length > 0 ? this.grow(0, boxes.length) : null
  }

  private grow(from: number, to: number): Branch {
    const { order, boxes } = this
    let [ax, ay, az, bx, by, bz] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let i = from; i < to; i++) {
      const { low, high } = nth(boxes, nth(order, i))
      ax = Math.min(ax, low.x)
      ay = Math.min(ay, low.y)
      az = Math.min(az, low.z)
      bx = Math.max(bx, high.x)
      by = Math.max(by, high.y)
      bz = Math.max(bz, high.z)
    }
    const box = { low: vec(ax, ay, az), high: vec(bx, by, bz) }
    if (to - from <= 4) return { box, from, to, left: null, right: null }
    const [x, y, z] = [bx - ax, by - ay, bz - az]
    const axis = x >= y && x >= z ? 'x' : y >= z ? 'y' : 'z'
    const half = box.low[axis] + box.high[axis]
    let middle = from
    for (let i = from; i < to; i++) {
      const item = nth(order, i)
      const { low, high } = nth(boxes, item)
      if (low[axis] + high[axis] >= half) continue
      order[i] = nth(order, middle)
      order[middle++] = item
    }
    // Everything in one place, or one large box around small ones: any split will do.
    if (middle === from || middle === to) middle = (from + to) >> 1
    return { box, from, to, left: this.grow(from, middle), right: this.grow(middle, to) }
  }

  near(box: Box, visit: (item: number) => void): void {
    this.walk((branch) => touching(branch, box), visit)
  }
  /** Everything a ray may hit, whichever way it goes along the line. */
  hit(from: Vec, way: Vec, visit: (item: number) => void): void {
    this.walk((box) => crosses(box, from, way), visit)
  }
  private walk(wanted: (box: Box) => boolean, visit: (item: number) => void): void {
    const open = this.root ? [this.root] : []
    for (let branch = open.pop(); branch; branch = open.pop()) {
      if (!wanted(branch.box)) continue
      if (branch.left && branch.right) open.push(branch.left, branch.right)
      else {
        for (let i = branch.from; i < branch.to; i++) {
          const item = nth(this.order, i)
          if (wanted(nth(this.boxes, item))) visit(item)
        }
      }
    }
  }
}

function crosses({ low, high }: Box, from: Vec, way: Vec): boolean {
  let [near, far] = [0, Infinity]
  for (const axis of ['x', 'y', 'z'] as const) {
    const [a, b, o, d] = [low[axis] - NEAR, high[axis] + NEAR, from[axis], way[axis]]
    if (Math.abs(d) < 1e-300) {
      if (o < a || o > b) return false
      continue
    }
    const [s, t] = [(a - o) / d, (b - o) / d]
    near = Math.max(near, Math.min(s, t))
    far = Math.min(far, Math.max(s, t))
    if (near > far) return false
  }
  return true
}

/** Uneven on purpose, so that a ray hardly ever runs along a face or through an edge. */
const WAYS = [vec(0.5381, 0.2713, 0.7979), vec(-0.6157, 0.7411, 0.2677), vec(0.2239, -0.8513, 0.4745), vec(0.8123, 0.4327, -0.3911), vec(-0.3169, -0.4733, -0.8219), vec(0.0917, 0.9733, 0.2103)]

/** Looks things up in a body: what is inside, and what a ray hits first. */
export class Finder {
  readonly tree: Tree
  private readonly regions = new Map<number, Region>()

  constructor(readonly solid: Solid) {
    this.tree = new Tree(solid.facets.map(({ loops }) => boxAround((loops[0] ?? []).map((id) => nth(solid.points, id)))))
  }
  facet = (index: number): Facet => nth(this.solid.facets, index)
  region(index: number): Region {
    const known = this.regions.get(index)
    if (known) return known
    const { normal, loops } = this.facet(index)
    const view = viewOf(normal)
    const made = new Region(loops.map((loop) => loop.map((id) => view(nth(this.solid.points, id)))))
    this.regions.set(index, made)
    return made
  }

  isInside(p: Vec): boolean {
    for (const way of WAYS) {
      let count = 0
      let clean = true
      this.tree.hit(p, way, (index) => {
        if (!clean) return
        const { normal, level } = this.facet(index)
        const slope = dot(normal, way)
        const t = (level - dot(normal, p)) / slope
        if (Math.abs(slope) < 1e-9 || !(t > 0)) return
        const where = this.region(index).where(viewOf(normal)(along(p, way, t)), 1e-9 + NEAR / 10)
        if (where === 'edge') clean = false
        else if (where === 'in') count += slope > 0 ? 1 : -1
      })
      if (clean) return count > 0
    }
    return false
  }

  /** The first facet a ray meets, and how far away it is. */
  first(from: Vec, way: Vec, least = NEAR): { distance: number; facet: number } | null {
    let best: { distance: number; facet: number } | null = null
    this.tree.hit(from, way, (index) => {
      const { normal, level } = this.facet(index)
      const slope = dot(normal, way)
      if (Math.abs(slope) < 1e-9) return
      const distance = (level - dot(normal, from)) / slope
      if (distance < least || (best && distance >= best.distance)) return
      if (this.region(index).where(viewOf(normal)(along(from, way, distance))) !== 'out') best = { distance, facet: index }
    })
    return best
  }
}
