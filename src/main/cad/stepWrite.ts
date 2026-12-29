import type { Shown } from './design'
import { shellsOf, shellVolume } from './answers'
import { heightOf, lineOf, outOf, settleOn, skinOf, type Skin } from './skin'
import { wayKey, type Solid } from './solid'
import { Finder } from './tree'
import { above, isCurved } from './surface'
import { along, beside, cross, dot, flipped, gap, nth, size, sub, times, unit, vec, type Vec } from './vec'

/**
 * Writes a STEP file (ISO 10303-21, AP214) with the true surfaces and curves, not the facets. Only where two round
 * surfaces cross, the curve between them is a spline that follows it to a fraction of a thousandth of a millimetre.
 */
export function writeStep(shown: readonly Shown[], when: Date): string {
  const lines: string[] = []
  const put = (text: string): string => `#${lines.push(text)}`
  const real = (value: number): string => {
    const text = (Math.abs(value) < 1e-12 ? 0 : value).toPrecision(15)
    const [digits = '0', power] = text.split('e')
    const short = digits.includes('.') ? digits.replace(/0+$/, '') : `${digits}.`
    return power ? `${short}E${power}` : short
  }
  const triple = ({ x, y, z }: Vec): string => `(${real(x)},${real(y)},${real(z)})`
  const point = (p: Vec): string => put(`CARTESIAN_POINT('',${triple(p)})`)
  const direction = (way: Vec): string => put(`DIRECTION('',${triple(way)})`)
  const frame = (origin: Vec, axis: Vec, start: Vec): string => put(`AXIS2_PLACEMENT_3D('',${point(origin)},${direction(axis)},${direction(start)})`)
  const list = (entries: readonly string[]): string => `(${entries.join(',')})`

  const context = put("APPLICATION_CONTEXT('core data for automotive mechanical design processes')")
  put(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${context})`)
  const productContext = put(`PRODUCT_CONTEXT('',${context},'mechanical')`)
  const designContext = put(`PRODUCT_DEFINITION_CONTEXT('part definition',${context},'design')`)
  const length = put('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))')
  const angle = put('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))')
  const solidAngle = put('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())')
  const accuracy = put(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),${length},'distance_accuracy_value','')`)
  const units = put(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${accuracy}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${length},${angle},${solidAngle}))REPRESENTATION_CONTEXT('',''))`)

  /** Characters outside of plain ASCII are written as their numbers. */
  const text = (value: string): string =>
    `'${[...value].map((char) => (char === "'" ? "''" : char === '\\' ? '\\\\' : /[ -~]/.test(char) ? char : `\\X4\\${(char.codePointAt(0) ?? 63).toString(16).toUpperCase().padStart(8, '0')}\\X0\\`)).join('')}'`

  for (const { part, solid } of shown) {
    const name = text(part.name)
    const breps = brepsOf(solid)
    const shape = put(`ADVANCED_BREP_SHAPE_REPRESENTATION(${name},${list([frame(vec(0, 0, 0), vec(0, 0, 1), vec(1, 0, 0)), ...breps])},${units})`)
    const product = put(`PRODUCT(${name},${name},'',(${productContext}))`)
    put(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${product}))`)
    const formation = put(`PRODUCT_DEFINITION_FORMATION('','',${product})`)
    const definition = put(`PRODUCT_DEFINITION('design','',${formation},${designContext})`)
    put(`SHAPE_DEFINITION_REPRESENTATION(${put(`PRODUCT_DEFINITION_SHAPE('','',${definition})`)},${shape})`)
  }
  const stamp = when.toISOString().slice(0, 19)
  return [
    'ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('JAY design'),'2;1');", `FILE_NAME('design.step','${stamp}',(''),(''),'JAY','JAY','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", 'ENDSEC;', 'DATA;',
    ...lines.map((line, i) => `#${i + 1}=${line};`), 'ENDSEC;', 'END-ISO-10303-21;', ''
  ].join('\n')

  function brepsOf(solid: Solid): string[] {
    const faces = facesOf(skinOf(solid, true))
    const shells = shellsOf(solid).map((facets) => ({ facets, volume: shellVolume(solid, facets) }))
    const outer = shells.filter(({ volume }) => volume > 0)
    const hollows = shells.filter(({ volume }) => volume <= 0)
    const shellOf = (facets: readonly number[]): string =>
      put(`CLOSED_SHELL('',${list([...new Set(facets.map((facet) => faces.names[nth(faces.faceOf, facet)] ?? ''))])})`)
    const finders = outer.length > 1 ? outer.map(({ facets }) => new Finder({ points: solid.points, facets: facets.map((facet) => nth(solid.facets, facet)) })) : []
    return outer.map(({ facets }, index) => {
      const inside = hollows.filter((hollow) => {
        if (outer.length === 1) return true
        const p = nth(solid.points, nth(nth(nth(solid.facets, nth(hollow.facets, 0)).loops, 0), 0))
        return finders[index]?.isInside(p) ?? false
      })
      const shell = shellOf(facets)
      if (inside.length === 0) return put(`MANIFOLD_SOLID_BREP('',${shell})`)
      return put(`BREP_WITH_VOIDS('',${shell},${list(inside.map((hollow) => put(`ORIENTED_CLOSED_SHELL('',*,${shellOf(hollow.facets)},.T.)`)))})`)
    })
  }

  function facesOf(skin: Skin): { names: string[]; faceOf: readonly number[] } {
    const { solid, faces, edges, faceOf } = skin
    // Corners go to where all their surfaces meet.
    const around = new Map<number, Set<number>>()
    solid.facets.forEach(({ loops }, facet) => {
      for (const id of loops.flat()) around.set(id, (around.get(id) ?? new Set()).add(facet))
    })
    const corners = new Map<number, { p: Vec; name: string }>()
    const cornerOf = (id: number): { p: Vec; name: string } => {
      const known = corners.get(id)
      if (known) return known
      const own = new Map([...(around.get(id) ?? [])].map((facet) => [nth(faceOf, facet), nth(solid.facets, facet)]))
      let p = nth(solid.points, id)
      for (let i = 0; i < 20; i++) p = settleOn(p, [...own.values()].map((facet) => heightOf(facet, p)))
      if (gap(p, nth(solid.points, id)) > 0.05) p = nth(solid.points, id)
      const made = { p, name: put(`VERTEX_POINT('',${point(p)})`) }
      corners.set(id, made)
      return made
    }

    /** The edge each side of a facet belongs to, and whether it runs along it. */
    const sides = new Map<number, { edge: number; forwards: boolean }>()
    const curves = edges.map((edge, index) => {
      const { ids, closed } = edge
      const all = closed ? [...ids, nth(ids, 0)] : ids
      for (let i = 0; i + 1 < all.length; i++) {
        sides.set(wayKey(nth(all, i), nth(all, i + 1)), { edge: index, forwards: true })
        sides.set(wayKey(nth(all, i + 1), nth(all, i)), { edge: index, forwards: false })
      }
      const [start, end] = [cornerOf(nth(all, 0)), cornerOf(nth(all, all.length - 1))]
      const { line, points } = lineOf(skin, edge)
      let curve: string
      if (line.kind === 'line') curve = put(`LINE('',${point(start.p)},${put(`VECTOR('',${direction(unit(sub(end.p, start.p)))},1.)`)})`)
      else if (line.kind === 'circle') {
        const first = unit(sub(start.p, line.center))
        const next = sub(nth(points, 1), line.center)
        const axis = dot(cross(first, next), line.direction) > 0 ? line.direction : flipped(line.direction)
        curve = put(`CIRCLE('',${frame(line.center, axis, first)},${real(line.radius)})`)
      } else curve = spline(skin, index, [start.p, ...points.slice(1, -1), end.p])
      return put(`EDGE_CURVE('',${start.name},${end.name},${curve},.T.)`)
    })

    const facetAlong = new Map<number, number>()
    solid.facets.forEach(({ loops }, facet) => {
      for (const loop of loops) loop.forEach((from, i) => facetAlong.set(wayKey(from, nth(loop, (i + 1) % loop.length)), facet))
    })
    const nextIn = (facet: number, from: number, to: number): number => {
      for (const loop of nth(solid.facets, facet).loops) {
        const at = loop.findIndex((id, i) => id === from && loop[(i + 1) % loop.length] === to)
        if (at >= 0) return nth(loop, (at + 2) % loop.length)
      }
      throw new Error('A side is missing')
    }
    const names = faces.map(({ surface, facets }) => {
      // Around every outline of the face, from one edge to the next.
      const starts = new Set<number>()
      const ways: [number, number][] = []
      for (const facet of facets) {
        for (const loop of nth(solid.facets, facet).loops) {
          loop.forEach((from, i) => {
            const to = nth(loop, (i + 1) % loop.length)
            if (!sides.has(wayKey(from, to))) return
            starts.add(wayKey(from, to))
            ways.push([from, to])
          })
        }
      }
      const bounds: string[] = []
      let biggest = { size: -1, at: 0 }
      for (const [first, second] of ways) {
        if (!starts.has(wayKey(first, second))) continue
        let [from, to] = [first, second]
        const loop: { edge: number; forwards: boolean }[] = []
        let span = 0
        while (starts.delete(wayKey(from, to))) {
          const side = sides.get(wayKey(from, to))
          if (side) loop.push(side)
          span += gap(nth(solid.points, from), nth(solid.points, to))
          let facet = facetAlong.get(wayKey(from, to)) ?? 0
          let next = nextIn(facet, from, to)
          // Through the facets of this face around the corner, until its next edge comes.
          while (!sides.has(wayKey(to, next))) {
            facet = facetAlong.get(wayKey(next, to)) ?? facet
            next = nextIn(facet, next, to)
          }
          ;[from, to] = [to, next]
        }
        // The outline may have started in the middle of an edge.
        const changes = loop.filter((side, i) => {
          const before = loop[(i + loop.length - 1) % loop.length]
          return loop.length === 1 || before?.edge !== side.edge || before.forwards !== side.forwards
        })
        const run = changes.length > 0 ? changes : loop.slice(0, 1)
        const ring = put(`EDGE_LOOP('',${list(run.map(({ edge, forwards }) => put(`ORIENTED_EDGE('',*,*,${nth(curves, edge)},${forwards ? '.T.' : '.F.'})`)))})`)
        if (span > biggest.size) biggest = { size: span, at: bounds.length }
        bounds.push(ring)
      }
      const facet = nth(solid.facets, nth(facets, 0))
      const p = nth(solid.points, nth(nth(facet.loops, 0), 0))
      const outside = !isCurved(surface) || dot(above(surface, p)?.normal ?? facet.normal, facet.normal) > 0
      if (bounds.length === 0) bounds.push(wholeOutline(skin, facets))
      const flat = surface.kind === 'plane' || surface.kind === 'other'
      const rings = bounds.map((ring, i) => put(`${flat && i === biggest.at ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',${ring},.T.)`))
      return put(`ADVANCED_FACE('',${list(rings)},${surfaceText(skin, nth(facets, 0))},${outside ? '.T.' : '.F.'})`)
    })
    return { names, faceOf }
  }

  function surfaceText(skin: Skin, index: number): string {
    const facet = nth(skin.solid.facets, index)
    const { surface } = facet
    const p = nth(skin.solid.points, nth(nth(facet.loops, 0), 0))
    switch (surface.kind) {
      case 'plane':
      case 'other':
        return put(`PLANE('',${frame(p, facet.normal, beside(facet.normal))})`)
      case 'cylinder':
        return put(`CYLINDRICAL_SURFACE('',${frame(surface.origin, surface.axis, beside(surface.axis))},${real(surface.radius)})`)
      case 'cone': {
        const axis = surface.slope > 0 ? surface.axis : flipped(surface.axis)
        const slope = Math.abs(surface.slope)
        const far = Math.max(...facet.loops.flat().map((id) => Math.abs(dot(sub(nth(skin.solid.points, id), surface.origin), axis))))
        return put(`CONICAL_SURFACE('',${frame(along(surface.origin, axis, far), axis, beside(axis))},${real(far * slope)},${real(Math.atan(slope))})`)
      }
      case 'sphere':
        return put(`SPHERICAL_SURFACE('',${frame(surface.origin, vec(0, 0, 1), vec(1, 0, 0))},${real(surface.radius)})`)
      case 'torus':
        return put(`TOROIDAL_SURFACE('',${frame(surface.origin, surface.axis, beside(surface.axis))},${real(surface.radius)},${real(surface.minor)})`)
    }
  }

  /** A ball or a ring without any edge still needs an outline: a corner, or the two circles it could be cut open at. */
  function wholeOutline(skin: Skin, facets: readonly number[]): string {
    const { surface } = nth(skin.solid.facets, nth(facets, 0))
    if (surface.kind === 'torus') {
      const { origin, axis, radius, minor } = surface
      const start = beside(axis)
      const p = along(origin, start, radius + minor)
      const corner = put(`VERTEX_POINT('',${point(p)})`)
      const big = put(`EDGE_CURVE('',${corner},${corner},${put(`CIRCLE('',${frame(origin, axis, start)},${real(radius + minor)})`)},.T.)`)
      const small = put(`EDGE_CURVE('',${corner},${corner},${put(`CIRCLE('',${frame(along(origin, start, radius), flipped(cross(axis, start)), start)},${real(minor)})`)},.T.)`)
      const side = (edge: string, way: string): string => put(`ORIENTED_EDGE('',*,*,${edge},${way})`)
      return put(`EDGE_LOOP('',${list([side(big, '.T.'), side(small, '.T.'), side(big, '.F.'), side(small, '.F.')])})`)
    }
    const top = surface.kind === 'sphere' ? along(surface.origin, vec(0, 0, 1), surface.radius) : vec(0, 0, 0)
    return put(`VERTEX_LOOP('',${put(`VERTEX_POINT('',${point(top)})`)})`)
  }

  /** A smooth curve through places on the true edge, with the true direction at each. */
  function spline(skin: Skin, index: number, points: readonly Vec[]): string {
    const { beside: sides, closed } = nth(skin.edges, index)
    const ways = points.map((p, i) => {
      const [left, right] = nth(sides, Math.min(sides.length - 1, i >> 1)).map((facet) => nth(skin.solid.facets, facet))
      const straight = unit(sub(points[i + 1] ?? (closed ? nth(points, 1) : p), points[i - 1] ?? (closed ? nth(points, points.length - 2) : p)))
      if (!left || !right) return straight
      const way = cross(outOf(left, p), outOf(right, p))
      if (size(way) < 1e-3) return straight
      return dot(way, straight) < 0 ? unit(times(way, -1)) : unit(way)
    })
    const poles = [nth(points, 0)]
    const knots = [0]
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [nth(points, i), nth(points, i + 1)]
      const far = gap(a, b)
      poles.push(along(a, nth(ways, i), far / 3), along(b, nth(ways, i + 1), -far / 3), b)
      knots.push(nth(knots, i) + far)
    }
    const counts = knots.map((_, i) => (i === 0 || i === knots.length - 1 ? '4' : '3'))
    return put(`B_SPLINE_CURVE_WITH_KNOTS('',3,${list(poles.map(point))},.UNSPECIFIED.,${closed ? '.T.' : '.F.'},.F.,${list(counts)},${list(knots.map(real))},.UNSPECIFIED.)`)
  }
}
