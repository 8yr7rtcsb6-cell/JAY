import type { StepPart } from '@shared/cad'
import {
  ellipse, freeSheet, hyperbola, lineCurve, parabola, placementOf, plainSurface, planeSheet, roundSheet, splineCurve, splineSheet,
  type Curve, type Placement, type Sheet, type Spline
} from './curves'
import { volumeOf } from './facts'
import { meshFaces, type RawEdge, type RawFace } from './sheets'
import { Builder, isClosed, Refused, turnedOut, type Solid } from './solid'
import type { Surface } from './surface'
import { add, after, along, anglesOf, back, cross, dot, gap, nth, size, STILL, sub, times, unit, vec, type Move, type Vec } from './vec'
import { StepText, type Entry, type Value } from './stepText'

/** Reads bodies, names and places from STEP files (AP203, AP214 and AP242). */

export interface ReadStep {
  parts: StepPart[]
  bodies: Solid[]
  /** Entries without a body, or with one that JAY can't follow. */
  skipped: number
}

const MOST_PARTS = 500
const DEEPEST = 40
const SOLIDS = new Set(['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'FACETED_BREP'])
const damaged = (): Refused => new Refused('damaged-step')

const refOf = (value: Value | undefined): number | null => (value !== null && typeof value === 'object' && 'ref' in value ? value.ref : null)
const ref = (value: Value | undefined): number => {
  const id = refOf(value)
  if (id === null) throw damaged()
  return id
}
const listOf = (value: Value | undefined): readonly Value[] => {
  if (!Array.isArray(value)) throw damaged()
  return value as readonly Value[]
}
/** Numbers may come with their kind, as in `LENGTH_MEASURE(1.)`. */
const real = (value: Value | undefined): number => {
  if (typeof value === 'number') return value
  if (value !== null && typeof value === 'object' && 'type' in value) return real(value.args[0])
  throw damaged()
}
const flag = (value: Value | undefined): boolean => value !== null && typeof value === 'object' && 'word' in value && value.word === 'T'
const text = (value: Value | undefined): string => (typeof value === 'string' ? value : '')

export function readStep(source: string, pause: () => void): ReadStep {
  const file = new StepText(source)
  const partOf = (id: number, ...types: string[]): Entry | null => file.parts(id).find(({ type }) => types.includes(type)) ?? null
  const need = (id: number, ...types: string[]): readonly Value[] => {
    const entry = partOf(id, ...types)
    if (!entry) throw damaged()
    return entry.args
  }

  // What refers to what, collected once.
  const nameOf = new Map<number, string>()
  const shapesOf = new Map<number, number[]>()
  const same = new Map<number, number[]>()
  const isChild = new Set<number>()
  const uses = new Map<number, { child: number; move: Move }[]>()
  const push = <T>(lists: Map<number, T[]>, key: number, entry: T): void => {
    const there = lists.get(key)
    if (there) there.push(entry)
    else lists.set(key, [entry])
  }
  const readers = new Map<number, Reader>()

  const placed: { shape: number; definition: number }[] = []
  const links: number[] = []
  const relations: number[] = []
  for (const id of file.numbers) {
    switch (file.typeOf(id)) {
      case 'SHAPE_DEFINITION_REPRESENTATION':
        placed.push({ shape: ref(need(id, 'SHAPE_DEFINITION_REPRESENTATION')[1]), definition: ref(need(id, 'SHAPE_DEFINITION_REPRESENTATION')[0]) })
        break
      case 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION':
        links.push(id)
        break
      case 'SHAPE_REPRESENTATION_RELATIONSHIP':
        relations.push(id)
    }
  }
  /** The product definition a shape belongs to. */
  const definitionOf = (shape: number): number | null => refOf(partOf(shape, 'PRODUCT_DEFINITION_SHAPE', 'PROPERTY_DEFINITION')?.args[2])
  const PRODUCTS = ['PRODUCT_DEFINITION', 'PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS']
  const productName = (definition: number): string => {
    const made = partOf(definition, ...PRODUCTS)
    const formation = refOf(made?.args[2])
    const product = formation === null ? null : refOf(nth(file.parts(formation), 0).args[2])
    const args = product === null ? undefined : partOf(product, 'PRODUCT')?.args
    return text(args?.[1]).trim() || text(args?.[0]).trim()
  }
  for (const { shape, definition } of placed) {
    const product = definitionOf(definition)
    if (product === null || !partOf(product, ...PRODUCTS)) continue
    push(shapesOf, product, shape)
    nameOf.set(shape, productName(product))
  }
  for (const id of relations) {
    const [, , a, b] = need(id, 'SHAPE_REPRESENTATION_RELATIONSHIP')
    const [left, right] = [refOf(a), refOf(b)]
    if (left === null || right === null) continue
    push(same, left, right)
    push(same, right, left)
  }
  for (const id of links) {
    const [relation, shape] = need(id, 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION')
    const parts = file.parts(ref(relation))
    const [one, two] = (parts.find(({ type }) => type === 'REPRESENTATION_RELATIONSHIP')?.args ?? []).slice(2).map(refOf)
    const transform = refOf(parts.find(({ type }) => type.endsWith('WITH_TRANSFORMATION'))?.args.at(-1))
    if (one == null || two == null) continue
    const use = definitionOf(ref(shape))
    const child = use === null ? null : refOf(nth(file.parts(use), 0).args[4])
    // Usually the first one is the part and the second what it goes into. Some programs write it the other way round.
    const turnedAround = child !== null && !related(one, child) && related(two, child)
    const [part, whole] = turnedAround ? [two, one] : [one, two]
    let move = STILL
    if (transform !== null) {
      const items = need(transform, 'ITEM_DEFINED_TRANSFORMATION')
      const [from, to] = turnedAround ? [items[3], items[2]] : [items[2], items[3]]
      move = after(moveTo(readerFor(whole).placement(ref(to))), back(moveTo(readerFor(part).placement(ref(from)))))
    }
    isChild.add(part)
    push(uses, whole, { child: part, move })
  }
  function related(shape: number, definition: number): boolean {
    const own = shapesOf.get(definition) ?? []
    return own.includes(shape) || own.some((entry) => (same.get(entry) ?? []).includes(shape))
  }
  function readerFor(shape: number): Reader {
    const context = refOf(nth(file.parts(shape), 0).args.at(-1)) ?? refOf(file.parts(shape).find(({ type }) => type === 'REPRESENTATION')?.args[2]) ?? 0
    const known = readers.get(context) ?? createReader(file, need, partOf, unitsOf(context))
    readers.set(context, known)
    return known
  }
  function unitsOf(context: number): { length: number; angle: number } {
    const units = { length: 1, angle: 1 }
    const listed = context ? partOf(context, 'GLOBAL_UNIT_ASSIGNED_CONTEXT') : null
    for (const unit of listed ? listOf(listed.args[0]) : []) {
      const parts = file.parts(ref(unit))
      const factor = factorOf(ref(unit), 0)
      if (parts.some(({ type }) => type === 'LENGTH_UNIT')) units.length = factor * 1000
      if (parts.some(({ type }) => type === 'PLANE_ANGLE_UNIT')) units.angle = factor
    }
    return units
  }
  /** In metres or radians. */
  function factorOf(unit: number, depth: number): number {
    if (depth > 5) throw damaged()
    const parts = file.parts(unit)
    const other = parts.find(({ type }) => type === 'CONVERSION_BASED_UNIT')
    if (other) {
      const [value, base] = file.parts(ref(other.args[1])).find(({ args }) => args.length >= 2)?.args ?? []
      return real(value) * factorOf(ref(base), depth + 1)
    }
    const prefix = parts.find(({ type }) => type === 'SI_UNIT')?.args.at(-2)
    const word = prefix && typeof prefix === 'object' && 'word' in prefix ? prefix.word : ''
    return { MILLI: 1e-3, CENTI: 1e-2, DECI: 1e-1, MICRO: 1e-6, NANO: 1e-9, KILO: 1e3 }[word] ?? 1
  }

  const parts: StepPart[] = []
  const bodies: Solid[] = []
  const made = new Map<string, Solid | null>()
  let skipped = 0
  let unread = 0
  const itemsOf = (shape: number): readonly Value[] => {
    const entries = file.parts(shape)
    const plain = entries.length === 1 ? entries[0]?.args[1] : entries.find(({ type }) => type === 'REPRESENTATION')?.args[1]
    return Array.isArray(plain) ? (plain as readonly Value[]) : []
  }

  function walk(shape: number, move: Move, name: string, depth: number, seen: ReadonlySet<number>): void {
    if (depth > DEEPEST || seen.has(shape)) return
    // The same shape can be described more than once, with the bodies in only one of them.
    const all = [shape]
    for (const entry of all) for (const other of same.get(entry) ?? []) if (!all.includes(other)) all.push(other)
    const own = all.map((entry) => nameOf.get(entry)).find(Boolean) ?? name
    const next = new Set([...seen, ...all])
    const solids: number[] = []
    let reader = readerFor(shape)
    for (const entry of all) {
      for (const value of itemsOf(entry)) {
        const id = refOf(value)
        if (id === null) continue
        const type = file.typeOf(id)
        if (SOLIDS.has(type)) {
          solids.push(id)
          reader = readerFor(entry)
        } else if (type === 'SHELL_BASED_SURFACE_MODEL') {
          // A closed skin without a body stands for one, as other programs see it too.
          const shells = listOf(need(id, 'SHELL_BASED_SURFACE_MODEL')[1]).map(ref).filter((shell) => file.typeOf(shell) === 'CLOSED_SHELL')
          solids.push(...shells)
          if (shells.length === 0) skipped++
          else reader = readerFor(entry)
        } else if (type === 'GEOMETRIC_CURVE_SET' || type === 'GEOMETRIC_SET' || type.startsWith('TESSELLATED')) skipped++
        else if (type === 'MAPPED_ITEM') {
          const [, source, target] = need(id, 'MAPPED_ITEM')
          const [origin, mapped] = need(ref(source), 'REPRESENTATION_MAP')
          const from = moveTo(readerFor(ref(mapped)).placement(ref(origin)))
          walk(ref(mapped), after(move, after(moveTo(readerFor(entry).placement(ref(target))), back(from))), own, depth + 1, next)
        }
      }
    }
    if (solids.length > 0) addPart(solids, reader, move, own)
    for (const entry of all) for (const { child, move: inner } of uses.get(entry) ?? []) walk(child, after(move, inner), own, depth + 1, next)
  }
  function addPart(solids: readonly number[], reader: Reader, move: Move, name: string): void {
    const key = solids.join()
    let body = made.get(key)
    if (body === undefined) {
      pause()
      body = reader.solid(solids, pause)
      made.set(key, body)
    }
    if (!body) {
      unread++
      return
    }
    if (parts.length >= MOST_PARTS) throw new Refused('too-many-parts')
    const { x, y, z } = move.shift
    parts.push({ name, index: bodies.length, position: [x + 0, y + 0, z + 0], rotation: anglesOf(move) })
    bodies.push(body)
  }

  const roots = placed.map(({ shape }) => shape).filter((shape, i, all) => nameOf.has(shape) && !isChild.has(shape) && all.indexOf(shape) === i)
  const reached = new Set<number>()
  for (const shape of roots) {
    if (reached.has(shape)) continue
    reached.add(shape)
    walk(shape, STILL, '', 0, new Set())
  }
  // Files without products, as simple programs write them.
  if (parts.length === 0 && unread === 0) {
    for (const id of file.numbers) if (file.typeOf(id).endsWith('SHAPE_REPRESENTATION') && !isChild.has(id)) walk(id, STILL, '', 0, new Set())
  }
  if (parts.length === 0) throw new Refused(unread > 0 ? 'unread-solids' : 'no-solids')
  return { parts, bodies, skipped: skipped + unread }
}

const moveTo = ({ origin, x, y, z }: Placement): Move => ({ rows: [vec(x.x, y.x, z.x), vec(x.y, y.y, z.y), vec(x.z, y.z, z.z)], shift: origin })

interface Reader {
  placement: (id: number) => Placement
  /** One body of one or more solids. Null when JAY can't follow it. */
  solid: (ids: readonly number[], pause: () => void) => Solid | null
}

function createReader(
  file: StepText,
  need: (id: number, ...types: string[]) => readonly Value[],
  partOf: (id: number, ...types: string[]) => Entry | null,
  { length, angle }: { length: number; angle: number }
): Reader {
  const kept = <T>(read: (id: number) => T): ((id: number) => T) => {
    const known = new Map<number, T>()
    return (id) => {
      const before = known.get(id)
      if (before !== undefined) return before
      const value = read(id)
      known.set(id, value)
      return value
    }
  }
  const triple = (value: Value | undefined, scale: number): Vec => {
    const [x, y, z] = listOf(value).map(real)
    return vec((x ?? 0) * scale, (y ?? 0) * scale, (z ?? 0) * scale)
  }
  const point = kept((id) => triple(need(id, 'CARTESIAN_POINT')[1], length))
  const direction = kept((id) => triple(need(id, 'DIRECTION')[1], 1))
  const maybeWay = (value: Value | undefined): Vec | null => {
    const id = refOf(value)
    return id === null ? null : direction(id)
  }
  const placement = kept((id): Placement => {
    const operator = partOf(id, 'CARTESIAN_TRANSFORMATION_OPERATOR_3D', 'CARTESIAN_TRANSFORMATION_OPERATOR')
    if (operator) {
      const args = file.parts(id).length > 1 ? operator.args : operator.args.slice(-5)
      const [x, y, origin, scale, z] = args.length >= 5 ? args.slice(-5) : [...args, null]
      if (scale != null && Math.abs(real(scale) - 1) > 1e-9) throw new Refused('damaged-step')
      const [a, b] = [maybeWay(x), maybeWay(y)]
      return placementOf(point(ref(origin)), maybeWay(z ?? null) ?? (a && b ? cross(a, b) : null), a)
    }
    const [, origin, z, x] = need(id, 'AXIS2_PLACEMENT_3D')
    return placementOf(point(ref(origin)), maybeWay(z), maybeWay(x))
  })

  const knotsOf = (counts: Value | undefined, values: Value | undefined): number[] => {
    const knots = listOf(values).map(real)
    return listOf(counts).flatMap((count, i) => Array<number>(Math.min(1000, real(count))).fill(nth(knots, i)))
  }
  /** Knots that some kinds of splines leave out. */
  const evenKnots = (kind: string, degree: number, poles: number): number[] => {
    if (kind.startsWith('UNIFORM')) return Array.from({ length: poles + degree + 1 }, (_, i) => i - degree)
    const inner = Array.from({ length: poles + degree + 1 }, (_, i) => i)
    if (kind.startsWith('BEZIER')) return inner.map((i) => Math.min(Math.floor((poles - 1) / degree), Math.max(0, Math.floor((i - 1) / degree))))
    return inner.map((i) => Math.min(poles - degree, Math.max(0, i - degree)))
  }
  const splineOk = ({ degree, knots }: Spline, poles: number): void => {
    if (!(degree >= 1 && degree <= 25 && poles > degree && knots.length === poles + degree + 1)) throw damaged()
  }

  const curve = kept((id: number): Curve => {
    const [first] = file.parts(id)
    const kind = first?.type ?? ''
    switch (kind) {
      case 'LINE': {
        const [, start, way] = need(id, 'LINE')
        const [, course, long] = need(ref(way), 'VECTOR')
        return lineCurve(point(ref(start)), times(unit(direction(ref(course))), Math.max(real(long), 1e-9) * length))
      }
      case 'CIRCLE': {
        const [, where, radius] = need(id, 'CIRCLE')
        return ellipse(placement(ref(where)), real(radius) * length, real(radius) * length)
      }
      case 'ELLIPSE': {
        const [, where, a, b] = need(id, 'ELLIPSE')
        return ellipse(placement(ref(where)), real(a) * length, real(b) * length)
      }
      case 'PARABOLA':
        return parabola(placement(ref(need(id, 'PARABOLA')[1])), real(need(id, 'PARABOLA')[2]) * length)
      case 'HYPERBOLA': {
        const [, where, a, b] = need(id, 'HYPERBOLA')
        return hyperbola(placement(ref(where)), real(a) * length, real(b) * length)
      }
      case 'TRIMMED_CURVE':
      case 'SURFACE_CURVE':
      case 'SEAM_CURVE':
      case 'INTERSECTION_CURVE':
      case 'BOUNDED_SURFACE_CURVE':
        return curve(ref(need(id, kind)[1]))
      case 'POLYLINE': {
        const poles = listOf(need(id, 'POLYLINE')[1]).map((p) => point(ref(p)))
        const spline = { degree: 1, knots: [0, ...poles.map((_, i) => i), poles.length - 1] }
        splineOk(spline, poles.length)
        return splineCurve(spline, poles, null)
      }
    }
    const parts = file.parts(id)
    const whole = parts.length === 1
    const own = parts.find(({ type }) => type === 'B_SPLINE_CURVE' || (whole && type.endsWith('_CURVE_WITH_KNOTS')) || (whole && /^(BEZIER|UNIFORM|QUASI_UNIFORM)_CURVE$/.test(type)))
    if (!own) throw new Refused('unread-solids')
    const args = whole ? own.args.slice(1) : own.args
    const degree = real(args[0])
    const poles = listOf(args[1]).map((p) => point(ref(p)))
    const knotted = parts.find(({ type }) => type === 'B_SPLINE_CURVE_WITH_KNOTS')
    const more = whole ? args.slice(5) : (knotted?.args ?? [])
    const kindOf = parts.map(({ type }) => type).find((type) => /^(BEZIER|UNIFORM|QUASI_UNIFORM)_CURVE$/.test(type)) ?? ''
    const spline = { degree, knots: knotted ? knotsOf(more[0], more[1]) : evenKnots(kindOf, degree, poles.length) }
    splineOk(spline, poles.length)
    const rational = parts.find(({ type }) => type === 'RATIONAL_B_SPLINE_CURVE')
    return splineCurve(spline, poles, rational ? listOf(rational.args[0]).map(real) : null)
  })

  /** The surface, and whether its normal is turned around against the file's. */
  const sheet = kept((id: number): { sheet: Sheet; turned: boolean } => {
    const [first] = file.parts(id)
    const kind = first?.type ?? ''
    const round = (made: (where: Placement, ...sizes: number[]) => Surface): { sheet: Sheet; turned: boolean } => {
      const [, where, ...sizes] = need(id, kind)
      const at = placement(ref(where))
      const surface = made(at, ...sizes.map((entry) => (typeof entry === 'number' || (entry && typeof entry === 'object' && 'type' in entry) ? real(entry) : 0)))
      if (surface.kind === 'plane' || surface.kind === 'other') return { sheet: planeSheet(at), turned: false }
      return { sheet: roundSheet(surface, at), turned: false }
    }
    switch (kind) {
      case 'PLANE':
        return { sheet: planeSheet(placement(ref(need(id, 'PLANE')[1]))), turned: false }
      case 'CYLINDRICAL_SURFACE':
        return round(({ origin, z }, radius = 0) => ({ kind: 'cylinder', origin, axis: z, radius: radius * length }))
      case 'CONICAL_SURFACE':
        return round(({ origin, z }, radius = 0, steep = 0) => {
          const slope = Math.tan(steep * angle)
          if (Math.abs(slope) < 1e-9) return { kind: 'cylinder', origin, axis: z, radius: radius * length }
          return { kind: 'cone', origin: along(origin, z, (-radius * length) / slope), axis: z, slope }
        })
      case 'SPHERICAL_SURFACE':
        return round(({ origin }, radius = 0) => ({ kind: 'sphere', origin, radius: radius * length }))
      case 'TOROIDAL_SURFACE':
      case 'DEGENERATE_TOROIDAL_SURFACE': {
        const made = round(({ origin, z }, radius = 0, minor = 0) => ({ kind: 'torus', origin, axis: z, radius: radius * length, minor: minor * length }))
        const { surface } = made.sheet
        // A ring that runs through itself has two skins, which the engine doesn't know.
        if (surface.kind === 'torus' && surface.radius <= surface.minor) throw new Refused('unread-solids')
        return made
      }
      case 'RECTANGULAR_TRIMMED_SURFACE':
      case 'CURVE_BOUNDED_SURFACE':
        return sheet(ref(need(id, kind)[1]))
      case 'SURFACE_OF_LINEAR_EXTRUSION':
      case 'SURFACE_OF_REVOLUTION':
        return swept(id, kind)
    }
    const parts = file.parts(id)
    const whole = parts.length === 1
    const own = parts.find(({ type }) => type === 'B_SPLINE_SURFACE' || (whole && /^(B_SPLINE_SURFACE_WITH_KNOTS|(BEZIER|UNIFORM|QUASI_UNIFORM)_SURFACE)$/.test(type)))
    if (!own) throw new Refused('unread-solids')
    const args = whole ? own.args.slice(1) : own.args
    const poles = listOf(args[2]).map((row) => listOf(row).map((p) => point(ref(p))))
    const knotted = parts.find(({ type }) => type === 'B_SPLINE_SURFACE_WITH_KNOTS')
    const more = whole ? args.slice(7) : (knotted?.args ?? [])
    const kindOf = parts.map(({ type }) => type).find((type) => /^(BEZIER|UNIFORM|QUASI_UNIFORM)_SURFACE$/.test(type)) ?? ''
    const [degreeU, degreeV] = [real(args[0]), real(args[1])]
    const wide = nth(poles, 0).length
    const u = { degree: degreeU, knots: knotted ? knotsOf(more[0], more[2]) : evenKnots(kindOf, degreeU, poles.length) }
    const v = { degree: degreeV, knots: knotted ? knotsOf(more[1], more[3]) : evenKnots(kindOf, degreeV, wide) }
    splineOk(u, poles.length)
    splineOk(v, wide)
    if (poles.some((row) => row.length !== wide)) throw damaged()
    const rational = parts.find(({ type }) => type === 'RATIONAL_B_SPLINE_SURFACE')
    const weights = rational ? listOf(rational.args[0]).map((row) => listOf(row).map(real)) : null
    return tipped(splineSheet(u, v, poles, weights), () => splineSheet(v, u, turnedPoles(poles), weights ? turnedPoles(weights) : null))
  })
  /** A whole side that is one place has to be a line of `v`. */
  function tipped(made: Sheet, other: () => Sheet): { sheet: Sheet; turned: boolean } {
    if (made.tips.length > 0) return { sheet: made, turned: false }
    const across = other()
    return across.tips.length > 0 ? { sheet: across, turned: true } : { sheet: made, turned: false }
  }

  function swept(id: number, kind: string): { sheet: Sheet; turned: boolean } {
    const [, base, way] = need(id, kind)
    const line = curve(ref(base))
    const [from, to] = line.range ?? (line.period !== null ? [0, line.period] : [-1, 1])
    const inner = line.stops(from, to)
    const places = (line.period !== null && !line.range ? [from, ...inner] : [from, ...inner, to]).map(line.at)
    if (places.length < 3) places.splice(1, 0, line.at((from + to) / 2))
    const pushed = kind === 'SURFACE_OF_LINEAR_EXTRUSION'
    const [origin, axis] = pushed
      ? [vec(0, 0, 0), unit(direction(ref(need(ref(way), 'VECTOR')[1])))]
      : [point(ref(need(ref(way), 'AXIS1_PLACEMENT')[1])), unit(maybeWay(need(ref(way), 'AXIS1_PLACEMENT')[2]) ?? vec(0, 0, 1))]
    /** The file's own normal at some place. */
    const middle = from + (to - from) * 0.37
    const p = line.at(middle)
    const step = (to - from) * 1e-5
    const run = sub(line.at(middle + step), line.at(middle - step))
    const normal = pushed ? cross(run, axis) : cross(cross(axis, sub(p, origin)), run)
    const plain = plainSurface(places, origin, axis, pushed ? 'pushed' : 'turned')
    if (plain) {
      const made = plain.surface.kind === 'plane' || plain.surface.kind === 'other' ? planeSheet(plain.placement) : roundSheet(plain.surface, plain.placement)
      const { u, v } = made.of(p)
      const own = cross(sub(made.at(u + 1e-5, v), made.at(u - 1e-5, v)), sub(made.at(u, v + 1e-5), made.at(u, v - 1e-5)))
      return { sheet: made, turned: dot(own, normal) < 0 }
    }
    if (pushed) {
      // It has no end, so the rows are as long as any edge may be. Places are found in the plane across.
      const flat = (q: Vec): Vec => along(q, axis, -dot(q, axis))
      const seen = { ...line }
      const cut = [from, ...inner, to]
      const flatAt = (t: number): Vec => flat(line.at(t))
      return {
        sheet: {
          ...freeSheet((u, v) => along(line.at(u), axis, v), [[from, to], [-1, 1]], [inner, []]),
          at: (u, v) => along(line.at(u), axis, v),
          of: (q) => {
            const u = nearestOn(cut, flatAt, seen.period, flat(q))
            return { u, v: dot(sub(q, line.at(u)), axis) }
          },
          scale: [size(sub(line.at(to), line.at(from))) / (to - from) || 1, 1],
          periods: [line.period, null],
          ranges: [[from, to], null],
          pieces: { u: freeSheet((u, v) => along(line.at(u), axis, v), [[from, to], [-1, 1]], [inner, []]).pieces.u, v: null }
        },
        turned: false
      }
    }
    const spin = (q: Vec, turn: number): Vec => {
      const away = sub(q, origin)
      const up = times(axis, dot(away, axis))
      const out = sub(away, up)
      return add(add(origin, up), add(times(out, Math.cos(turn)), times(cross(axis, out), Math.sin(turn))))
    }
    const eighths = Array.from({ length: 15 }, (_, i) => ((i + 1) * Math.PI) / 8)
    return { sheet: freeSheet((u, v) => spin(line.at(v), u), [[0, 2 * Math.PI], [from, to]], [eighths, inner]), turned: false }
  }

  const vertex = kept((id) => point(ref(need(id, 'VERTEX_POINT')[1])))
  const edge = kept((id): RawEdge => {
    const [, start, end, line, forwards] = need(id, 'EDGE_CURVE')
    return { start: vertex(ref(start)), end: vertex(ref(end)), curve: curve(ref(line)), forwards: flag(forwards) }
  })

  function faceOf(id: number, straight: Map<string, RawEdge>, around: boolean): RawFace {
    const [, bounds, surface, sense] = need(id, 'ADVANCED_FACE', 'FACE_SURFACE')
    const { sheet: made, turned } = sheet(ref(surface))
    const outward = flag(sense) !== turned
    const loops = listOf(bounds).flatMap((bound) => {
      const [, ring, own] = nth(file.parts(ref(bound)), 0).args
      const sides = ringOf(ref(ring), straight)
      // Loops run around the face's normal. The mesher wants them around the sheet's.
      const ways = flag(own) === outward ? sides : sides.toReversed().map((side) => ({ ...side, forwards: !side.forwards }))
      return ways.length > 0 ? [ways] : []
    })
    return { sheet: made, outward: outward === around, loops }
  }
  function ringOf(id: number, straight: Map<string, RawEdge>): { edge: RawEdge; forwards: boolean }[] {
    const type = file.typeOf(id)
    if (type === 'VERTEX_LOOP') return []
    if (type === 'EDGE_LOOP') {
      return listOf(need(id, 'EDGE_LOOP')[1]).map((entry) => {
        const [, , , own, forwards] = need(ref(entry), 'ORIENTED_EDGE')
        return { edge: edge(ref(own)), forwards: flag(forwards) }
      })
    }
    const corners = listOf(need(id, 'POLY_LOOP')[1]).map(ref)
    return corners.map((a, i) => {
      const b = nth(corners, (i + 1) % corners.length)
      const [low, high] = [Math.min(a, b), Math.max(a, b)]
      const key = `${low} ${high}`
      const known = straight.get(key) ?? { start: point(low), end: point(high), curve: lineCurve(point(low), sub(point(high), point(low))), forwards: true }
      straight.set(key, known)
      return { edge: known, forwards: a === low }
    })
  }

  /** The faces of a shell. One that is used the other way round has all of them turned. */
  function shellOf(id: number, straight: Map<string, RawEdge>): RawFace[] {
    const oriented = partOf(id, 'ORIENTED_CLOSED_SHELL')
    if (oriented) return shellOf(ref(oriented.args[2]), straight)
    return listOf(need(id, 'CLOSED_SHELL')[1]).map((face) => faceOf(ref(face), straight, true))
  }

  return {
    placement,
    solid(ids, pause) {
      const builts: Solid[] = []
      for (const id of ids) {
        const type = file.typeOf(id)
        const shells = type === 'CLOSED_SHELL' ? [id] : [ref(nth(file.parts(id), 0).args[1]), ...(type === 'BREP_WITH_VOIDS' ? listOf(need(id, type)[2]).map(ref) : [])]
        const straight = new Map<string, RawEdge>()
        for (const [index, shell] of shells.entries()) {
          let solid: Solid
          try {
            const builder = new Builder()
            meshFaces(alike(shellOf(shell, straight)), builder, pause)
            solid = builder.build()
          } catch (error) {
            if (error instanceof Refused && !['unread-solids', 'damaged-step'].includes(error.code)) throw error
            // A file may hold anything. A body that leads the engine astray is left out like one it doesn't know.
            return null
          }
          if (solid.facets.length === 0 || !isClosed(solid)) return null
          // Skins look out of the material, those of hollows into the hollow. Not every program keeps to that.
          const volume = volumeOf(solid)
          builts.push(volume > 0 === (index === 0) ? solid : turnedOut(solid))
        }
      }
      const points = builts.flatMap((solid) => solid.points)
      let start = 0
      const facets = builts.flatMap((solid) => {
        const from = start
        start += solid.points.length
        return solid.facets.map((facet) => ({ ...facet, loops: facet.loops.map((loop) => loop.map((corner) => corner + from)) }))
      })
      return { points, facets }
    }
  }
}

/**
 * Next to each other, two faces run along their edge in opposite directions. Some programs get that wrong for
 * surfaces they had to mirror while writing, so the few that disagree with the others are turned around.
 */
function alike(faces: readonly RawFace[]): RawFace[] {
  const users = new Map<RawEdge, { face: number; way: boolean }[]>()
  faces.forEach(({ loops, outward }, face) => {
    for (const { edge, forwards } of loops.flat()) users.set(edge, [...(users.get(edge) ?? []), { face, way: forwards === outward }])
  })
  const beside: { face: number; differs: boolean }[][] = faces.map(() => [])
  for (const [a, b, ...more] of users.values()) {
    if (!a || !b || more.length > 0 || a.face === b.face) continue
    beside[a.face]?.push({ face: b.face, differs: a.way === b.way })
    beside[b.face]?.push({ face: a.face, differs: a.way === b.way })
  }
  const turned = new Map<number, boolean>()
  faces.forEach((_, start) => {
    if (turned.has(start)) return
    turned.set(start, false)
    const group = [start]
    for (const at of group) {
      for (const { face, differs } of beside[at] ?? []) {
        if (turned.has(face)) continue
        turned.set(face, differs !== turned.get(at))
        group.push(face)
      }
    }
    const wrong = group.filter((face) => turned.get(face)).length
    if (wrong > group.length / 2) for (const face of group) turned.set(face, !turned.get(face))
  })
  return faces.map((face, i) =>
    turned.get(i) ? { ...face, loops: face.loops.map((loop) => loop.toReversed().map(({ edge, forwards }) => ({ edge, forwards: !forwards }))) } : face
  )
}

const turnedPoles = <T>(rows: readonly (readonly T[])[]): T[][] => nth(rows, 0).map((_, j) => rows.map((row) => nth(row, j)))

/** The closest of some values of a function, made exact in small steps. */
function nearestOn(values: readonly number[], at: (t: number) => Vec, period: number | null, p: Vec): number {
  const [low, high] = [nth(values, 0), nth(values, values.length - 1)]
  let t = values.reduce((best, value) => (gap(at(value), p) < gap(at(best), p) ? value : best), low)
  const h = (high - low) * 1e-6
  const keep = (value: number): number => (period === null ? Math.min(high, Math.max(low, value)) : low + ((((value - low) % period) + period) % period))
  for (let i = 0; i < 30; i++) {
    const way = times(sub(at(Math.min(high, t + h)), at(Math.max(low, t - h))), 1 / (Math.min(high, t + h) - Math.max(low, t - h)))
    const square = dot(way, way)
    if (square === 0) break
    const next = keep(t + dot(sub(p, at(t)), way) / square)
    const step = Math.abs(next - t)
    t = next
    if (step < h * 1e-7) break
  }
  return t
}
