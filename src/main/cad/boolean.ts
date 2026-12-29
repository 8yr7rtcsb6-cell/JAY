import { gapToSide, nested, Region, viewOf, type Side, type Spot } from './flat'
import { boxOf, EMPTY, edgeKey, isClosed, Pool, settle, tidyLoop, trace, type Facet, type Solid } from './solid'
import { Finder, Tree } from './tree'
import { cross, dot, gap, gapToLine, mix, NEAR, nth, shareAlong, touching, type Box, type Vec } from './vec'

/**
 * Joins, cuts and overlaps bodies.
 *
 * Every pair of facets that meet leaves a line in both. The lines divide a facet into cells, and each cell lies
 * inside the other body, outside of it, or on its skin. Which cells stay decides what comes out. Corners are
 * shared through one pool, and a new corner on a side is told to every facet at that side, so nothing gapes.
 */
export type Mode = 'add' | 'cut' | 'overlap'

interface Piece {
  facet: Facet
  /** Which body it is from. */
  side: 0 | 1
  index: number
  view: (p: Vec) => Spot
  region: Region
  /** Lines the other body leaves here. */
  cuts: [number, number][]
  /** Corners somewhere on it that aren't the end of a line. */
  marks: Set<number>
  /** Facets of the other body in the same plane. */
  level: Piece[]
}

export function combine(a: Solid, b: Solid, mode: Mode): Solid {
  const solid = attempt(a, b, mode)
  if (solid && isClosed(solid)) return solid
  // Rounding went against it. A shift far below anything that can be made changes how the last digits fall.
  for (const by of [3.1e-6, -7.3e-6]) {
    const shift = { x: by, y: by * 0.7, z: by * 1.3 }
    const again = attempt(a, { points: b.points.map((p) => ({ x: p.x + shift.x, y: p.y + shift.y, z: p.z + shift.z })), facets: b.facets.map((facet) => ({ ...facet, level: facet.level + dot(facet.normal, shift) })) }, mode)
    if (again && isClosed(again)) return again
  }
  throw new Error('The bodies could not be combined without a gap')
}

/** Bodies that are apart need no work, only new numbers. */
function sideBySide(solids: readonly Solid[]): Solid {
  const points: Vec[] = []
  const facets: Facet[] = []
  for (const solid of solids) {
    const first = points.length
    for (const p of solid.points) points.push(p)
    for (const facet of solid.facets) facets.push({ ...facet, loops: facet.loops.map((loop) => loop.map((id) => id + first)) })
  }
  return { points, facets }
}

/** Joins many bodies at once, such as the drills of a row of holes. */
export function gather(solids: readonly Solid[]): Solid {
  const bodies = solids.filter(({ facets }) => facets.length > 0).map((solid) => ({ solid, box: boxOf(solid), finder: new Finder(solid), used: false }))
  const tree = new Tree(bodies.map(({ box }) => box))
  // Those that touch become one, one after the other. The rest is put side by side in one go, because joining costs the most.
  return sideBySide(
    bodies.flatMap((first) => {
      if (first.used) return []
      first.used = true
      const group = [first]
      for (const body of group) {
        tree.near(body.box, (index) => {
          const other = nth(bodies, index)
          if (other.used || areApart(body, other)) return
          other.used = true
          group.push(other)
        })
      }
      return [group.map(({ solid }) => solid).reduce((sum, solid) => combine(sum, solid, 'add'))]
    })
  )
}

interface Body {
  solid: Solid
  box: Box
  finder: Finder
}
/** Whether neither touches the other or is inside it. A frame around a hole is apart from it, although their boxes aren't. */
function areApart(a: Body, b: Body): boolean {
  let meet = false
  const [small, large] = a.solid.facets.length < b.solid.facets.length ? [a, b] : [b, a]
  for (const box of small.finder.tree.boxes) {
    if (!meet && touching(box, large.box)) large.finder.tree.near(box, () => (meet = true))
  }
  const inside = (one: Body, other: Body): boolean => startsOf(one.solid).some((p) => other.finder.isInside(p))
  return !meet && !inside(a, b) && !inside(b, a)
}

/** One corner of each closed skin, because a body can be in several pieces. */
function startsOf({ points, facets }: Solid): Vec[] {
  const above = points.map((_, id) => id)
  const top = (id: number): number => {
    let at = id
    while (nth(above, at) !== at) at = above[at] = nth(above, nth(above, at))
    return at
  }
  for (const { loops } of facets) {
    const to = top(nth(nth(loops, 0), 0))
    for (const id of loops.flat()) above[top(id)] = to
  }
  return [...new Set(facets.map(({ loops }) => top(nth(nth(loops, 0), 0))))].map((id) => nth(points, id))
}

/** Whether looking at only a part of its sides is worth the search. */
const isLarge = ({ loops }: Facet): boolean => loops.length > 8 || loops.reduce((sum, { length }) => sum + length, 0) > 64

function attempt(a: Solid, b: Solid, mode: Mode): Solid | null {
  if (a.facets.length === 0 || b.facets.length === 0) return mode === 'add' ? (a.facets.length ? a : b) : mode === 'cut' ? a : EMPTY
  if (!touching(boxOf(a), boxOf(b))) return mode === 'add' ? sideBySide([a, b]) : mode === 'cut' ? a : EMPTY
  const pool = new Pool()
  const bodies = [a, b].map((solid, side) => {
    const ids = solid.points.map((p) => pool.add(p))
    const facets = solid.facets.flatMap((facet) => {
      const kept = facet.loops.map((loop) => tidyLoop(loop.map((id) => nth(ids, id)))).filter((loop) => loop !== null)
      return kept.length > 0 ? [{ ...facet, loops: kept }] : []
    })
    return { side: side as 0 | 1, finder: new Finder({ points: pool.points, facets }) }
  }) as [{ side: 0; finder: Finder }, { side: 1; finder: Finder }]
  const pieces = bodies.map(({ side, finder }) =>
    finder.solid.facets.map(
      (facet, index): Piece => ({
        facet, side, index, view: viewOf(facet.normal),
        // Made when it is needed, because most facets of a large body are never touched.
        get region() {
          return finder.region(index)
        },
        cuts: [], marks: new Set(), level: []
      })
    )
  ) as [Piece[], Piece[]]

  /** New corners on a side, for the facets on both sides of it. */
  const onEdge = new Map<number, Set<number>>()
  const tell = (from: number, to: number, id: number): void => {
    if (id === from || id === to) return
    const key = edgeKey(from, to)
    const there = onEdge.get(key)
    if (there) there.add(id)
    else onEdge.set(key, new Set([id]))
  }
  const endsOf = ({ facet }: Piece, { loop, index }: Side): [number, number] => {
    const ids = nth(facet.loops, loop)
    return [nth(ids, index), nth(ids, (index + 1) % ids.length)]
  }
  const heightOver = ({ normal, level }: Facet, p: Vec): number => {
    const height = dot(normal, p) - level
    return Math.abs(height) <= NEAR ? 0 : height
  }

  /** Where a side goes through a plane, if it does. */
  const crossingAt = (from: number, to: number, ha: number, hb: number): number | null => {
    if (!((ha < 0 && hb > 0) || (ha > 0 && hb < 0))) return null
    // Always worked out from the same end, so that both facets at this side get the same corner.
    const id = pool.add(from < to ? mix(pool.at(from), pool.at(to), ha / (ha - hb)) : mix(pool.at(to), pool.at(from), hb / (hb - ha)))
    tell(from, to, id)
    return id
  }
  const boxOfPiece = ({ side, index }: Piece): Box => nth(bodies[side].finder.tree.boxes, index)
  /** The sides of a facet that come near another one. A plate with many holes has thousands, and hardly any of them count. */
  const sidesNear = function* (piece: Piece, other: Piece): Generator<[number, number]> {
    const { low, high } = boxOfPiece(other)
    const [from, to] = [piece.view(low), piece.view(high)]
    for (const side of piece.region.between(from.v - NEAR, to.v + NEAR)) {
      if (Math.max(side.a.u, side.b.u) >= from.u - NEAR && Math.min(side.a.u, side.b.u) <= to.u + NEAR) yield endsOf(piece, side)
    }
  }

  /** Where a facet's sides go through the plane of another one. */
  const through = (piece: Piece, other: Piece): Set<number> | 'level' | null => {
    const plane = other.facet
    if (isLarge(piece.facet)) {
      const way = cross(piece.facet.normal, plane.normal)
      if (dot(way, way) >= 1e-10) {
        const near = new Set<number>()
        for (const [from, to] of sidesNear(piece, other)) {
          const [ha, hb] = [heightOver(plane, pool.at(from)), heightOver(plane, pool.at(to))]
          if (ha === 0) near.add(from)
          if (hb === 0) near.add(to)
          const id = crossingAt(from, to, ha, hb)
          if (id !== null) near.add(id)
        }
        return near
      }
    }
    let [below, over] = [false, false]
    const found = new Set<number>()
    const heights = piece.facet.loops.map((loop) =>
      loop.map((id) => {
        const height = heightOver(plane, pool.at(id))
        if (height < 0) below = true
        else if (height > 0) over = true
        else found.add(id)
        return height
      })
    )
    if (!below && !over) return 'level'
    if (!(below && over)) return found.size > 0 ? found : null
    piece.facet.loops.forEach((loop, at) => {
      const row = nth(heights, at)
      for (let i = 0; i < loop.length; i++) {
        const j = (i + 1) % loop.length
        const id = crossingAt(nth(loop, i), nth(loop, j), nth(row, i), nth(row, j))
        if (id !== null) found.add(id)
      }
    })
    return found
  }

  const meet = (f: Piece, g: Piece): void => {
    const own = through(f, g)
    if (own === null) return
    const others = own === 'level' ? 'level' : through(g, f)
    if (others === null) return
    const way = cross(f.facet.normal, g.facet.normal)
    if (own === 'level' || others === 'level') {
      if (dot(way, way) < 1e-10) sameLevel(f, g)
      return
    }
    const line = [...new Set([...own, ...others])]
      .map((id) => ({ id, t: dot(pool.at(id), way) }))
      .sort((x, y) => x.t - y.t)
    const inBoth = (p: Vec): boolean => f.region.where(f.view(p)) !== 'out' && g.region.where(g.view(p)) !== 'out'
    let last = false
    for (let i = 0; i < line.length; i++) {
      const { id } = nth(line, i)
      const next = line[i + 1]
      const joined = next !== undefined && inBoth(mix(pool.at(id), pool.at(next.id), 0.5))
      if (joined) {
        f.cuts.push([id, next.id])
        g.cuts.push([id, next.id])
      } else if (!last && inBoth(pool.at(id))) {
        f.marks.add(id)
        g.marks.add(id)
      }
      last = joined
    }
  }

  /** Two facets in one plane: each gets the other's sides as lines. */
  const sameLevel = (f: Piece, g: Piece): void => {
    f.level.push(g)
    g.level.push(f)
    for (const loop of g.facet.loops) {
      loop.forEach((from, i) => {
        const to = nth(loop, (i + 1) % loop.length)
        const [a, b] = [f.view(pool.at(from)), f.view(pool.at(to))]
        const [low, high] = [Math.min(a.v, b.v), Math.max(a.v, b.v)]
        for (const side of f.region.between(low - NEAR, high + NEAR)) {
          const [min, max] = [Math.min(side.a.u, side.b.u), Math.max(side.a.u, side.b.u)]
          if (max < Math.min(a.u, b.u) - NEAR || min > Math.max(a.u, b.u) + NEAR) continue
          const [c, d] = endsOf(f, side)
          const ends = new Set([from, to, c, d])
          if (ends.size === 4) {
            const cut = crossing(pool.at(from), pool.at(to), pool.at(c), pool.at(d))
            if (cut) {
              const id = pool.add(cut)
              tell(from, to, id)
              tell(c, d, id)
            }
          }
          for (const id of [c, d]) if (id !== from && id !== to && gapToLine(pool.at(id), pool.at(from), pool.at(to)) <= NEAR) tell(from, to, id)
          for (const id of [from, to]) if (id !== c && id !== d && gapToLine(pool.at(id), pool.at(c), pool.at(d)) <= NEAR) tell(c, d, id)
        }
        f.cuts.push([from, to])
      })
    }
    for (const side of sidesNear(f, g)) g.cuts.push(side)
  }

  const [first, second] = pieces
  first.forEach((piece) => {
    const box = nth(bodies[0].finder.tree.boxes, piece.index)
    bodies[1].finder.tree.near(box, (index) => meet(piece, nth(second, index)))
  })

  // A corner may lie on a side without having come from it. Everyone at that side has to know.
  for (const piece of [...first, ...second]) {
    if (piece.cuts.length === 0 && piece.marks.size === 0) continue
    for (const id of new Set([...piece.cuts.flat(), ...piece.marks])) {
      const p = pool.at(id)
      for (const side of piece.region.sidesAt(piece.view(p))) {
        const [from, to] = endsOf(piece, side)
        if (gapToLine(p, pool.at(from), pool.at(to)) <= NEAR) tell(from, to, id)
      }
    }
  }
  const alongEdge = (from: number, to: number): number[] => {
    const there = onEdge.get(edgeKey(from, to))
    if (!there) return [from, to]
    const [a, b] = [pool.at(from), pool.at(to)]
    return [from, ...[...there].sort((x, y) => shareAlong(pool.at(x), a, b) - shareAlong(pool.at(y), a, b)), to]
  }

  const cells = [...first, ...second].map((piece) => ({ piece, loops: divide(piece) }))

  /** The cells of a facet, each with its outside first. Null when nothing touches it. */
  function divide(piece: Piece): number[][][] | null {
    const { facet, view, region } = piece
    const sides = facet.loops.map((loop) => {
      const all: number[] = []
      loop.forEach((from, i) => all.push(...alongEdge(from, nth(loop, (i + 1) % loop.length)).slice(0, -1)))
      return all
    })
    if (piece.cuts.length === 0) return sides.some((loop, i) => loop.length !== nth(facet.loops, i).length) ? [sides] : null
    const spots = new Map<number, Spot>()
    const spotOf = (id: number): Spot => {
      const known = spots.get(id) ?? view(pool.at(id))
      spots.set(id, known)
      return known
    }
    const skin = new Set<number>()
    for (const loop of sides) loop.forEach((from, i) => skin.add(edgeKey(from, nth(loop, (i + 1) % loop.length))))
    const inner = new Map<number, [number, number]>()
    const corners = [...new Set([...sides.flat(), ...piece.cuts.flat(), ...piece.cuts.flatMap(([from, to]) => alongEdge(from, to))])]
      .map((id) => ({ id, spot: spotOf(id) }))
      .sort((a, b) => a.spot.u - b.spot.u)
    const startAt = (u: number): number => {
      let [low, high] = [0, corners.length]
      while (low < high) {
        const middle = (low + high) >> 1
        if (nth(corners, middle).spot.u < u) low = middle + 1
        else high = middle
      }
      return low
    }
    for (const [from, to] of piece.cuts) {
      const [a, b] = [spotOf(from), spotOf(to)]
      const on: number[] = []
      const [lowV, highV, highU] = [Math.min(a.v, b.v) - NEAR, Math.max(a.v, b.v) + NEAR, Math.max(a.u, b.u) + NEAR]
      for (let i = startAt(Math.min(a.u, b.u) - NEAR); i < corners.length; i++) {
        const { id, spot } = nth(corners, i)
        if (spot.u > highU) break
        if (spot.v < lowV || spot.v > highV || id === from || id === to) continue
        if (gapToSide(spot, a, b) <= NEAR && gapToLine(pool.at(id), pool.at(from), pool.at(to)) <= NEAR) on.push(id)
      }
      on.sort((x, y) => shareAlong(pool.at(x), pool.at(from), pool.at(to)) - shareAlong(pool.at(y), pool.at(from), pool.at(to)))
      const chain = [from, ...on, to]
      for (let i = 0; i + 1 < chain.length; i++) {
        const [c, d] = [nth(chain, i), nth(chain, i + 1)]
        const key = edgeKey(c, d)
        if (c === d || skin.has(key) || inner.has(key)) continue
        const [p, q] = [spotOf(c), spotOf(d)]
        if (region.where({ u: (p.u + q.u) / 2, v: (p.v + q.v) / 2 }, 1e-9) === 'in') inner.set(key, [c, d])
      }
    }
    // A line that ends in the middle of nowhere divides nothing.
    const degree = new Map<number, number>()
    const touch = (id: number, by: number): number => {
      const now = (degree.get(id) ?? 0) + by
      degree.set(id, now)
      return now
    }
    for (const loop of sides) for (const id of loop) touch(id, 2)
    for (const [from, to] of inner.values()) {
      touch(from, 1)
      touch(to, 1)
    }
    for (let changed = true; changed; ) {
      changed = false
      for (const [key, [from, to]] of inner) {
        if (degree.get(from) !== 1 && degree.get(to) !== 1) continue
        inner.delete(key)
        touch(from, -1)
        touch(to, -1)
        changed = true
      }
    }
    if (inner.size === 0) return [sides]
    const ways: [number, number][] = []
    for (const loop of sides) loop.forEach((from, i) => ways.push([from, nth(loop, (i + 1) % loop.length)]))
    for (const [from, to] of inner.values()) ways.push([from, to], [to, from])
    const loops = trace(ways, spotOf)
    return nested(loops.map((loop) => loop.map(spotOf))).map(({ outside, holes }) => [nth(loops, outside), ...holes.map((hole) => nth(loops, hole))])
  }

  // Which cells stay.
  const kept: Facet[] = []
  const keep = (piece: Piece, loops: readonly (readonly number[])[], where: 'in' | 'out' | 'same' | 'against'): void => {
    const { facet, side } = piece
    const stays =
      side === 0
        ? mode === 'add' ? where === 'out' || where === 'same' : mode === 'cut' ? where === 'out' || where === 'against' : where === 'in' || where === 'same'
        : mode === 'add' ? where === 'out' : where === 'in'
    if (!stays) return
    if (side === 1 && mode === 'cut') {
      const { x, y, z } = facet.normal
      kept.push({ surface: facet.surface, normal: { x: -x, y: -y, z: -z }, level: -facet.level, loops: loops.map((loop) => loop.toReversed()) })
    } else kept.push({ ...facet, loops })
  }
  const middleOf = ({ facet, view }: Piece, loops: readonly (readonly number[])[]): Vec => {
    const spot = new Region(loops.map((loop) => loop.map((id) => view(pool.at(id))))).middle()
    return lift(facet, spot)
  }

  // Facets nothing touches are all on the same side as their neighbours, so one of them speaks for all.
  const byEdge = [new Map<number, number[]>(), new Map<number, number[]>()] as const
  cells.forEach(({ piece, loops }, index) => {
    if (loops || piece.level.length > 0) return
    for (const loop of piece.facet.loops) {
      loop.forEach((from, i) => {
        const key = edgeKey(from, nth(loop, (i + 1) % loop.length))
        const there = byEdge[piece.side].get(key)
        if (there) there.push(index)
        else byEdge[piece.side].set(key, [index])
      })
    }
  })
  const done = new Set<number>()
  cells.forEach(({ piece, loops }, index) => {
    const other = bodies[piece.side === 0 ? 1 : 0].finder
    if (loops || piece.level.length > 0) {
      for (const cell of loops ?? [piece.facet.loops]) {
        const p = middleOf(piece, cell)
        const partner = piece.level.find((entry) => entry.region.where(entry.view(p)) === 'in')
        keep(piece, cell, partner ? (dot(partner.facet.normal, piece.facet.normal) > 0 ? 'same' : 'against') : other.isInside(p) ? 'in' : 'out')
      }
      return
    }
    if (done.has(index)) return
    const where = other.isInside(middleOf(piece, piece.facet.loops)) ? 'in' : 'out'
    const open = [index]
    done.add(index)
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      const { piece: here } = nth(cells, at)
      keep(here, here.facet.loops, where)
      for (const loop of here.facet.loops) {
        loop.forEach((from, i) => {
          const key = edgeKey(from, nth(loop, (i + 1) % loop.length))
          for (const next of byEdge[here.side].get(key) ?? []) {
            if (done.has(next)) continue
            done.add(next)
            open.push(next)
          }
        })
      }
    }
  })
  return settle({ points: pool.points, facets: kept })
}

/** Where two sides in one plane cross, away from their ends. */
function crossing(a: Vec, b: Vec, c: Vec, d: Vec): Vec | null {
  const [u, v] = [{ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, { x: d.x - c.x, y: d.y - c.y, z: d.z - c.z }]
  const w = cross(u, v)
  const flat = dot(w, w)
  if (flat < 1e-24 * dot(u, u) * dot(v, v) || flat === 0) return null
  const between = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z }
  const [s, t] = [dot(cross(between, v), w) / flat, dot(cross(between, u), w) / flat]
  if (s < 0 || s > 1 || t < 0 || t > 1) return null
  const p = mix(a, b, s)
  return [a, b, c, d].some((end) => gap(end, p) <= NEAR) ? null : p
}

/** From the flat view back onto the plane. */
function lift({ normal, level }: Facet, { u, v }: Spot): Vec {
  const [x, y, z] = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)]
  if (z >= x && z >= y) {
    const [px, py] = normal.z > 0 ? [u, v] : [v, u]
    return { x: px, y: py, z: (level - normal.x * px - normal.y * py) / normal.z }
  }
  if (x >= y) {
    const [py, pz] = normal.x > 0 ? [u, v] : [v, u]
    return { x: (level - normal.y * py - normal.z * pz) / normal.x, y: py, z: pz }
  }
  const [pz, px] = normal.y > 0 ? [u, v] : [v, u]
  return { x: px, y: (level - normal.x * px - normal.z * pz) / normal.y, z: pz }
}
