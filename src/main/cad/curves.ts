import { above, onto, type Surface } from './surface'
import { add, along, beside, cross, dot, gap, nth, size, sub, times, unit, vec, type Vec } from './vec'

/** Curves and surfaces of STEP files as functions of one or two numbers. */

export interface Curve {
  at: (t: number) => Vec
  /** The number that belongs to a place on it. */
  of: (p: Vec) => number
  /** Comes back to where it was after this much. */
  period: number | null
  range: readonly [number, number] | null
  /** Numbers between which it runs smoothly and turns by less than a quarter. */
  stops: (from: number, to: number) => number[]
}

export interface Placement {
  origin: Vec
  x: Vec
  y: Vec
  z: Vec
}
export function placementOf(origin: Vec, z: Vec | null, x: Vec | null): Placement {
  const axis = z && size(z) > 0 ? unit(z) : vec(0, 0, 1)
  const free = x ? along(x, axis, -dot(x, axis)) : vec(1, 0, 0)
  const start = size(free) > 1e-9 && x ? unit(free) : Math.abs(axis.x) < 0.9 ? unit(along(vec(1, 0, 0), axis, -axis.x)) : beside(axis)
  return { origin, x: start, y: cross(axis, start), z: axis }
}
const inPlacement = ({ origin, x, y }: Placement, p: Vec): [number, number] => {
  const way = sub(p, origin)
  return [dot(way, x), dot(way, y)]
}

const even = (from: number, to: number, count: number): number[] => Array.from({ length: Math.max(0, count - 1) }, (_, i) => from + ((to - from) * (i + 1)) / count)
const TURN = 2 * Math.PI

export function lineCurve(origin: Vec, way: Vec): Curve {
  const square = Math.max(dot(way, way), 1e-300)
  return { at: (t) => along(origin, way, t), of: (p) => dot(sub(p, origin), way) / square, period: null, range: null, stops: () => [] }
}
/** A circle when both radii are the same. */
export function ellipse(placement: Placement, a: number, b: number): Curve {
  const { origin, x, y } = placement
  return {
    at: (t) => along(along(origin, x, a * Math.cos(t)), y, b * Math.sin(t)),
    of: (p) => {
      const [u, v] = inPlacement(placement, p)
      return Math.atan2(v / b, u / a)
    },
    period: TURN,
    range: null,
    stops: (from, to) => even(from, to, Math.max(1, Math.ceil(Math.abs(to - from) / (TURN / 16) - 1e-9)))
  }
}
export function parabola(placement: Placement, focal: number): Curve {
  const { origin, x, y } = placement
  return {
    at: (t) => along(along(origin, x, focal * t * t), y, 2 * focal * t),
    of: (p) => inPlacement(placement, p)[1] / 2 / focal,
    period: null,
    range: null,
    stops: (from, to) => even(from, to, 16)
  }
}
export function hyperbola(placement: Placement, a: number, b: number): Curve {
  const { origin, x, y } = placement
  return {
    at: (t) => along(along(origin, x, a * Math.cosh(t)), y, b * Math.sinh(t)),
    of: (p) => Math.asinh(inPlacement(placement, p)[1] / b),
    period: null,
    range: null,
    stops: (from, to) => even(from, to, 16)
  }
}

/** The span a number falls in, and what each control point counts for there. */
function weightsAt(knots: readonly number[], degree: number, count: number, t: number): { first: number; shares: number[] } {
  let [low, high] = [degree, count]
  if (t >= nth(knots, count)) low = count - 1
  else {
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (t < nth(knots, middle)) high = middle
      else low = middle
    }
  }
  while (low > degree && nth(knots, low) === nth(knots, low + 1)) low--
  const shares = [1]
  const [left, right] = [[0], [0]]
  for (let j = 1; j <= degree; j++) {
    left[j] = t - nth(knots, low + 1 - j)
    right[j] = nth(knots, low + j) - t
    let saved = 0
    for (let r = 0; r < j; r++) {
      const wide = nth(right, r + 1) + nth(left, j - r)
      const share = wide === 0 ? 0 : nth(shares, r) / wide
      shares[r] = saved + nth(right, r + 1) * share
      saved = nth(left, j - r) * share
    }
    shares[j] = saved
  }
  return { first: low - degree, shares }
}

export interface Spline {
  degree: number
  knots: readonly number[]
}
const inside = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))
const spansOf = (knots: readonly number[], from: number, to: number): number[] => [...new Set(knots)].filter((knot) => knot > from + 1e-12 && knot < to - 1e-12)

export function splineCurve({ degree, knots }: Spline, poles: readonly Vec[], weights: readonly number[] | null): Curve {
  const range = [nth(knots, degree), nth(knots, poles.length)] as const
  const at = (t: number): Vec => {
    const { first, shares } = weightsAt(knots, degree, poles.length, inside(t, ...range))
    let [sum, whole] = [vec(0, 0, 0), 0]
    shares.forEach((share, i) => {
      const weight = share * (weights ? nth(weights, first + i) : 1)
      sum = along(sum, nth(poles, first + i), weight)
      whole += weight
    })
    return times(sum, 1 / whole)
  }
  const closed = gap(at(range[0]), at(range[1])) < 1e-6
  const stops = (from: number, to: number): number[] => {
    const all = [from, ...spansOf(knots, from, to), to]
    return all.slice(1).flatMap((end, i) => [...even(nth(all, i), end, degree === 1 ? 1 : 2 * degree), ...(i + 2 < all.length ? [end] : [])])
  }
  let samples: { t: number; p: Vec }[] | null = null
  return {
    at,
    of: (p) => {
      samples ??= [range[0], ...stops(...range), range[1]].map((t) => ({ t, p: at(t) }))
      return closestOn(samples, at, range, p)
    },
    period: closed ? range[1] - range[0] : null,
    range,
    stops
  }
}

/** Looks near the closest sample, and then takes ever smaller steps. */
function closestOn(samples: readonly { t: number; p: Vec }[], at: (t: number) => Vec, range: readonly [number, number], p: Vec): number {
  let best = 0
  samples.forEach((sample, i) => {
    if (gap(sample.p, p) < gap(nth(samples, best).p, p)) best = i
  })
  let t = nth(samples, best).t
  const h = (range[1] - range[0]) * 1e-6
  for (let i = 0; i < 30; i++) {
    const [low, high] = [inside(t - h, ...range), inside(t + h, ...range)]
    const way = times(sub(at(high), at(low)), 1 / (high - low))
    const square = dot(way, way)
    if (square === 0) break
    const next = inside(t + dot(sub(p, at(t)), way) / square, ...range)
    const step = Math.abs(next - t)
    t = next
    if (step < h * 1e-7) break
  }
  // On a sharp bend the way back may lead astray, and then the sample was better.
  return gap(at(t), p) <= gap(nth(samples, best).p, p) ? t : nth(samples, best).t
}

/** A surface as a function of `u` and `v`. Seen with `u` to the right and `v` up, it is seen from where its normal points. */
export interface Sheet {
  readonly surface: Surface
  at: (u: number, v: number) => Vec
  of: (p: Vec) => { u: number; v: number }
  /** How long a step of one is, roughly. */
  readonly scale: readonly [number, number]
  readonly periods: readonly [number | null, number | null]
  /** Values of `v` where a whole line of the sheet is one place. */
  readonly tips: readonly number[]
  /** How far it goes, when it ends. */
  readonly ranges: readonly [readonly [number, number] | null, readonly [number, number] | null]
  /** Into how many pieces it has to be cut, for round and for freeform ones. */
  readonly pieces: { u: readonly number[] | 'round' | null; v: readonly number[] | 'round' | null }
}

export function planeSheet({ origin, x, y }: Placement): Sheet {
  return {
    surface: { kind: 'plane' },
    at: (u, v) => along(along(origin, x, u), y, v),
    of: (p) => ({ u: dot(sub(p, origin), x), v: dot(sub(p, origin), y) }),
    scale: [1, 1],
    periods: [null, null],
    tips: [],
    ranges: [null, null],
    pieces: { u: null, v: null }
  }
}

/** Cylinders, cones, balls and rings. */
export function roundSheet(surface: Exclude<Surface, { kind: 'plane' | 'other' }>, { x, y, z }: Placement): Sheet {
  const { origin } = surface
  const angleOf = (p: Vec): number => Math.atan2(dot(sub(p, origin), y), dot(sub(p, origin), x))
  const out = (u: number): Vec => add(times(x, Math.cos(u)), times(y, Math.sin(u)))
  const up = (p: Vec): number => dot(sub(p, origin), z)
  const away = (p: Vec): number => size(along(sub(p, origin), z, -up(p)))
  const common = { surface, ranges: [null, null], tips: [] } as const
  switch (surface.kind) {
    case 'cylinder':
      return {
        ...common,
        at: (u, v) => along(along(origin, out(u), surface.radius), z, v),
        of: (p) => ({ u: angleOf(p), v: up(p) }),
        scale: [surface.radius, 1],
        periods: [TURN, null],
        pieces: { u: 'round', v: null }
      }
    case 'cone':
      return {
        ...common,
        at: (u, v) => along(along(origin, out(u), v * surface.slope), z, v),
        of: (p) => ({ u: angleOf(p), v: up(p) }),
        scale: [1, 1],
        periods: [TURN, null],
        tips: [0],
        pieces: { u: 'round', v: null }
      }
    case 'sphere':
      return {
        ...common,
        at: (u, v) => along(along(origin, out(u), surface.radius * Math.cos(v)), z, surface.radius * Math.sin(v)),
        of: (p) => ({ u: angleOf(p), v: Math.atan2(up(p), away(p)) }),
        scale: [surface.radius, surface.radius],
        periods: [TURN, null],
        tips: [-Math.PI / 2, Math.PI / 2],
        ranges: [null, [-Math.PI / 2, Math.PI / 2]],
        pieces: { u: 'round', v: 'round' }
      }
    case 'torus':
      return {
        ...common,
        at: (u, v) => along(along(origin, out(u), surface.radius + surface.minor * Math.cos(v)), z, surface.minor * Math.sin(v)),
        of: (p) => ({ u: angleOf(p), v: Math.atan2(up(p), away(p) - surface.radius) }),
        scale: [surface.radius + surface.minor, surface.minor],
        periods: [TURN, TURN],
        pieces: { u: 'round', v: 'round' }
      }
  }
}

/** How finely a freeform surface is cut, in millimetres. */
const FREE = 0.01
const MOST_LINES = 160

/** Any smooth function of two numbers. Places on it are found by looking near the closest one of a grid. */
export function freeSheet(at: (u: number, v: number) => Vec, ranges: readonly [readonly [number, number], readonly [number, number]], stops: readonly [readonly number[], readonly number[]]): Sheet {
  const [[u0, u1], [v0, v1]] = ranges
  const [us, vs] = [[u0, ...stops[0], u1], [v0, ...stops[1], v1]]
  const grid = us.map((u) => vs.map((v) => at(u, v)))
  const lengthOf = (points: Vec[]): number => points.slice(1).reduce((sum, p, i) => sum + gap(p, nth(points, i)), 0)
  const across = vs.map((_, j) => grid.map((row) => nth(row, j)))
  const scale = [Math.max(...across.map(lengthOf), 1e-9) / (u1 - u0), Math.max(...grid.map(lengthOf), 1e-9) / (v1 - v0)] as const
  const same = (a: Vec[], b: Vec[]): boolean => a.every((p, i) => gap(p, nth(b, i)) < 1e-6)
  const periods = [same(nth(grid, 0), nth(grid, us.length - 1)) ? u1 - u0 : null, same(nth(across, 0), nth(across, vs.length - 1)) ? v1 - v0 : null] as const
  const tips = [0, vs.length - 1].filter((j) => same(nth(across, j), nth(across, j).map(() => nth(nth(across, j), 0)))).map((j) => nth(vs, j))

  /** More lines where the straight way between two of them would be too far off. */
  const refined = (values: readonly number[], place: (value: number, other: number) => Vec, others: readonly number[]): number[] => {
    const step = (nth(others, others.length - 1) - nth(others, 0)) * 1e-4
    /** Long strips between two lines that point different ways would lie at a slant, however narrow they are. */
    const twisted = (value: number, end: number): boolean =>
      others.slice(0, -1).some((other) => {
        const [a, b] = [value, end].map((line) => sub(place(line, other + step), place(line, other)))
        if (!a || !b) return false
        const far = size(a) * size(b)
        return far > 1e-18 && dot(a, b) < far * 0.97
      })
    let lines = [...values]
    for (let round = 0; round < 6 && lines.length < MOST_LINES; round++) {
      const next = lines.flatMap((value, i) => {
        const end = lines[i + 1]
        if (end === undefined) return [value]
        const half = (value + end) / 2
        const off = Math.max(...others.map((other) => gap(place(half, other), times(add(place(value, other), place(end, other)), 0.5))))
        return off > FREE || twisted(value, end) ? [value, half] : [value]
      })
      if (next.length === lines.length) break
      lines = next
    }
    return lines
  }
  const few = (values: readonly number[]): number[] => values.filter((_, i) => i % Math.max(1, Math.floor(values.length / 8)) === 0 || i === values.length - 1)
  /** Places are often asked for one after the other, so the last answer is a good start for the next. */
  let last: { p: Vec; u: number; v: number } | null = null
  let samples: { u: number; v: number; p: Vec }[] | null = null
  const pieces = { u: refined(us, (u, v) => at(u, v), few(vs)), v: refined(vs, (v, u) => at(u, v), few(us)) }

  return {
    surface: { kind: 'other' },
    at,
    of: (p) => {
      const near = last && gap(p, last.p) < 1 ? polish(p, last.u, last.v) : null
      const found = near && gap(at(near.u, near.v), p) < 1e-5 ? near : search(p)
      last = { p, ...found }
      return found
    },
    scale,
    periods,
    tips,
    ranges,
    pieces
  }

  /** From the nearest few places on the net, because the very nearest can lead to the wrong side of a tight bend. */
  function search(p: Vec): { u: number; v: number } {
    samples ??= pieces.u.flatMap((u) => pieces.v.map((v) => ({ u, v, p: at(u, v) })))
    const nearest: { far: number; u: number; v: number }[] = []
    for (const { u, v, p: q } of samples) {
      const far = gap(p, q)
      if (nearest.length === 6 && far >= nth(nearest, 5).far) continue
      const place = nearest.findIndex((entry) => far < entry.far)
      nearest.splice(place < 0 ? nearest.length : place, 0, { far, u, v })
      if (nearest.length > 6) nearest.pop()
    }
    let best = { far: Infinity, u: u0, v: v0 }
    for (const start of nearest) {
      const { u, v } = polish(p, start.u, start.v)
      const far = gap(at(u, v), p)
      if (far < best.far) best = { far, u, v }
      if (far < 1e-6) break
    }
    return best
  }
  function polish(p: Vec, startU: number, startV: number): { u: number; v: number } {
    let [u, v] = [startU, startV]
    const [hu, hv] = [(u1 - u0) * 1e-6, (v1 - v0) * 1e-6]
    for (let i = 0; i < 40; i++) {
      const [a, b, c, d] = [inside(u - hu, u0, u1), inside(u + hu, u0, u1), inside(v - hv, v0, v1), inside(v + hv, v0, v1)]
      const du = times(sub(at(b, v), at(a, v)), 1 / (b - a))
      const dv = times(sub(at(u, d), at(u, c)), 1 / (d - c))
      const way = sub(p, at(u, v))
      const [aa, bb, ab, x, y] = [dot(du, du), dot(dv, dv), dot(du, dv), dot(way, du), dot(way, dv)]
      const area = aa * bb - ab * ab
      let [su, sv] = area > 1e-12 * aa * bb ? [(x * bb - y * ab) / area, (y * aa - x * ab) / area] : [aa > 0 ? x / aa : 0, bb > 0 && aa < bb * 1e-9 ? y / bb : 0]
      if (area <= 1e-12 * aa * bb && aa * 1e9 < bb) [su, sv] = [0, y / bb]
      const wrap = (value: number, low: number, high: number, period: number | null): number =>
        period === null ? inside(value, low, high) : low + ((((value - low) % period) + period) % period)
      // A long step may jump over a bend.
      const most = 0.25
      const nextU = wrap(u + inside(su, -(u1 - u0) * most, (u1 - u0) * most), u0, u1, periods[0])
      const nextV = wrap(v + inside(sv, -(v1 - v0) * most, (v1 - v0) * most), v0, v1, periods[1])
      const step = Math.max(Math.abs(nextU - u) / (u1 - u0), Math.abs(nextV - v) / (v1 - v0))
      ;[u, v] = [nextU, nextV]
      if (step < 1e-13) break
    }
    return { u, v }
  }
}

export function splineSheet(alongU: Spline, alongV: Spline, poles: readonly (readonly Vec[])[], weights: readonly (readonly number[])[] | null): Sheet {
  const ranges = [
    [nth(alongU.knots, alongU.degree), nth(alongU.knots, poles.length)],
    [nth(alongV.knots, alongV.degree), nth(alongV.knots, nth(poles, 0).length)]
  ] as const
  const at = (u: number, v: number): Vec => {
    const a = weightsAt(alongU.knots, alongU.degree, poles.length, inside(u, ...ranges[0]))
    const b = weightsAt(alongV.knots, alongV.degree, nth(poles, 0).length, inside(v, ...ranges[1]))
    let [x, y, z, whole] = [0, 0, 0, 0]
    a.shares.forEach((share, i) => {
      const row = nth(poles, a.first + i)
      const own = weights ? nth(weights, a.first + i) : null
      b.shares.forEach((other, j) => {
        const p = nth(row, b.first + j)
        const weight = share * other * (own ? nth(own, b.first + j) : 1)
        x += p.x * weight
        y += p.y * weight
        z += p.z * weight
        whole += weight
      })
    })
    return vec(x / whole, y / whole, z / whole)
  }
  const stops = ([from, to]: readonly [number, number], { knots, degree }: Spline): number[] => {
    const all = [from, ...spansOf(knots, from, to), to]
    return all.slice(1).flatMap((end, i) => [...even(nth(all, i), end, degree === 1 ? 1 : 4), ...(i + 2 < all.length ? [end] : [])])
  }
  return freeSheet(at, ranges, [stops(ranges[0], alongU), stops(ranges[1], alongV)])
}

/** Recognises a surface made by pushing or turning a curve. Null when it is really freeform. */
export function plainSurface(places: readonly Vec[], origin: Vec, axis: Vec, way: 'pushed' | 'turned'): { surface: Surface; placement: Placement } | null {
  const [a, b, c] = [nth(places, 0), nth(places, places.length >> 1), nth(places, places.length - 1)]
  const fits = (surface: Surface): boolean => places.every((p) => Math.abs(above(surface, p)?.distance ?? 1) < 1e-6 && gap(onto(surface, p), p) < 1e-6)
  if (way === 'pushed') {
    // Seen along the push, the curve is a line or a piece of a circle.
    const flat = (p: Vec): Vec => along(sub(p, a), axis, -dot(sub(p, a), axis))
    const [q, r] = [flat(b), flat(c)]
    const far = size(r) > size(q) ? r : q
    if (size(far) < 1e-9) return null
    const normal = unit(cross(far, axis))
    if (places.every((p) => Math.abs(dot(sub(p, a), normal)) < 1e-6)) return { surface: { kind: 'plane' }, placement: placementOf(a, normal, axis) }
    const w = cross(q, r)
    const square = dot(w, w)
    if (square < 1e-18) return null
    const center = add(a, times(add(times(cross(w, q), dot(r, r)), times(cross(r, w), dot(q, q))), 1 / (2 * square)))
    const surface: Surface = { kind: 'cylinder', origin: center, axis, radius: gap(center, a) }
    return fits(surface) ? { surface, placement: placementOf(center, axis, null) } : null
  }
  const spot = (p: Vec): { r: number; h: number } => {
    const h = dot(sub(p, origin), axis)
    return { r: size(along(sub(p, origin), axis, -h)), h }
  }
  const [f, g] = [spot(a), spot(c)]
  const placement = placementOf(origin, axis, null)
  const candidates: Surface[] = []
  if (places.every((p) => Math.abs(spot(p).h - f.h) < 1e-6)) return { surface: { kind: 'plane' }, placement: placementOf(along(origin, axis, f.h), axis, null) }
  if (Math.abs(f.r - g.r) < 1e-9) candidates.push({ kind: 'cylinder', origin, axis, radius: f.r })
  else if (Math.abs(f.h - g.h) > 1e-9) {
    const slope = (g.r - f.r) / (g.h - f.h)
    candidates.push({ kind: 'cone', origin: along(origin, axis, f.h - f.r / slope), axis, slope })
  }
  const m = spot(b)
  const bend = (m.r - f.r) * (g.h - f.h) - (m.h - f.h) * (g.r - f.r)
  if (Math.abs(bend) > 1e-9) {
    const [x1, y1, x2, y2] = [m.r - f.r, m.h - f.h, g.r - f.r, g.h - f.h]
    const twice = 2 * (x1 * y2 - y1 * x2)
    const [s1, s2] = [x1 * x1 + y1 * y1, x2 * x2 + y2 * y2]
    const [r, h] = [f.r + (y2 * s1 - y1 * s2) / twice, f.h + (x1 * s2 - x2 * s1) / twice]
    const minor = Math.hypot(f.r - r, f.h - h)
    const middle = along(origin, axis, h)
    candidates.push(Math.abs(r) < 1e-7 ? { kind: 'sphere', origin: middle, radius: minor } : { kind: 'torus', origin: middle, axis, radius: r, minor })
  }
  const surface = candidates.find((entry) => (entry.kind !== 'torus' || entry.radius > entry.minor) && fits(entry))
  return surface ? { surface, placement } : null
}
