import type { FeatureOf } from '@shared/cad'
import { combine } from './boolean'
import { SIDE_INFO } from './features'
import { volumeOf } from './facts'
import { settleOn, skinOf } from './skin'
import { boxOf, isClosed, planeOf, Refused, trianglesOf, type Facet, type Solid } from './solid'
import { above, grown } from './surface'
import { Finder } from './tree'
import { dot, NEAR, nth, type Vec } from './vec'

/**
 * Leaves only walls. Every face moves inwards by the thickness, the corners go to where the moved faces meet, and
 * the smaller body that makes is cut out. A side that stays open moves outwards instead, so the cut goes through.
 */
export function hollowed(solid: Solid, { thickness, open }: FeatureOf<'hollow'>): Solid {
  const skin = skinOf(solid)
  const openFaces = new Set<number>()
  if (open && open !== 'none') {
    const { out, spot } = SIDE_INFO[open]
    const edge = dot(spot(boxOf(solid), 0, 0), out)
    skin.faces.forEach(({ surface, facets }, index) => {
      const facet = nth(solid.facets, nth(facets, 0))
      if (surface.kind === 'plane' && dot(facet.normal, out) > 1 - 1e-9 && Math.abs(facet.level - edge) < 1e-4) openFaces.add(index)
    })
    if (openFaces.size === 0) throw new Refused('no-side')
  }

  /** Each face where it ends up. */
  const targets = skin.faces.map(({ surface, facets }, index) => {
    const facet = nth(solid.facets, nth(facets, 0))
    const by = openFaces.has(index) ? 1 : -thickness
    if (surface.kind === 'plane') return { surface, distance: (p: Vec) => ({ distance: dot(facet.normal, p) - facet.level - by, normal: facet.normal }) }
    // Out of the material can mean towards the axis, as in a hole.
    const p = nth(solid.points, nth(nth(facet.loops, 0), 0))
    const outside = dot(above(surface, p)?.normal ?? facet.normal, facet.normal) > 0
    const next = grown(surface, outside ? by : -by)
    if (!next) throw new Refused('walls-too-thick')
    return { surface: next, distance: (q: Vec) => above(next, q) ?? { distance: 0, normal: facet.normal } }
  })
  const around: Set<number>[] = solid.points.map(() => new Set())
  solid.facets.forEach(({ loops }, facet) => {
    for (const id of loops.flat()) nth(around, id).add(nth(skin.faceOf, facet))
  })
  const points = solid.points.map((p, id) => {
    const near = [...nth(around, id)].map((face) => nth(targets, face))
    let at = p
    for (let round = 0; round < 200; round++) {
      let worst = 0
      at = settleOn(at, near.map(({ distance }) => distance(at)))
      for (const { distance } of near) worst = Math.max(worst, Math.abs(distance(at).distance))
      if (worst < 1e-10) return at
    }
    throw new Refused('walls-too-thick')
  })

  const facets: Facet[] = []
  solid.facets.forEach((facet, index) => {
    const target = nth(targets, nth(skin.faceOf, index)).surface
    const surface = facet.surface.kind === 'plane' ? facet.surface : target
    const plane = planeOf(nth(facet.loops, 0).map((id) => nth(points, id)))
    // What turned around or shrank to nothing had no room for the wall.
    if (!plane || dot(plane.normal, facet.normal) < 0.5) throw new Refused('walls-too-thick')
    const flat = facet.loops.every((loop) => loop.every((id) => Math.abs(dot(plane.normal, nth(points, id)) - plane.level) < NEAR / 4))
    if (flat) facets.push({ ...facet, surface, ...plane })
    else {
      for (const corners of trianglesOf({ points: solid.points, facets: [] }, facet)) {
        const own = planeOf(corners.map((id) => nth(points, id)))
        if (own) facets.push({ surface, ...own, loops: [corners] })
      }
    }
  })
  const core: Solid = { points, facets }
  if (!isClosed(core) || volumeOf(core) < NEAR) throw new Refused('walls-too-thick')
  const result = combine(solid, core, 'cut')
  if (result.facets.length === 0) throw new Refused('walls-too-thick')

  // The core has to stay a wall's thickness away from every face that isn't open.
  const finder = new Finder(solid)
  const wall = thickness * 0.98 - 0.01
  for (const { loops, normal } of facets) {
    const p = nth(points, nth(nth(loops, 0), 0))
    if (openFaces.size > 0 && !finder.isInside(p)) continue
    const hit = finder.first(p, normal)
    if (!hit || (hit.distance < wall && !openFaces.has(nth(skin.faceOf, hit.facet)))) throw new Refused('walls-too-thick')
  }
  return result
}
