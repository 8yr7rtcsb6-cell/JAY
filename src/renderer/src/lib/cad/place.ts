import { Box3, Euler, Matrix4, Vector3 } from 'three'
import type { CadBody, CadDesign, CadEdge, CadFace, CadPart, Cut, PLANES, Point, Shifts } from '@shared/cad'
import type { Vec3 } from '@shared/scene'
import { separate } from '@/features/stage/explode'

/** Where parts are. Millimetres with Z up, as in every CAD program. */

const RADIANS = Math.PI / 180

const matrixOf = ({ position, rotation: [x, y, z] }: Pick<CadPart, 'position' | 'rotation'>): Matrix4 =>
  // Around the fixed X axis first, then Y, then Z, as the worker does it.
  new Matrix4().makeRotationFromEuler(new Euler(x * RADIANS, y * RADIANS, z * RADIANS, 'ZYX')).setPosition(...position)

/** A place in the assembly, seen from the part. */
export const toPart = (part: Pick<CadPart, 'position' | 'rotation'>, point: Vec3): Vec3 =>
  new Vector3(...point).applyMatrix4(matrixOf(part).invert()).toArray()

const FLAT = { top: [0, 1], front: [0, 2], right: [1, 2] } as const
/** The edges of a part as someone sees them who draws on one of its planes. */
export function flatLines(part: Pick<CadPart, 'position' | 'rotation'>, { lines, edges }: Pick<CadBody, 'lines' | 'edges'>, plane: (typeof PLANES)[number]): Point[][] {
  const turn = matrixOf(part).invert()
  const [across, up] = FLAT[plane]
  const places = Array.from({ length: lines.length / 3 }, (_, i): Point => {
    const place = new Vector3().fromArray(lines, i * 3).applyMatrix4(turn).toArray()
    return [place[across], place[up]]
  })
  let at = 0
  return edges.map(({ points }) => places.slice(at, (at += points)))
}

/** What was picked, with what the CAD engine says about it. */
export type Picked = { part: string; index: number } & ({ kind: 'face'; facts: CadFace } | { kind: 'edge'; facts: CadEdge })

const isRound = ({ kind, facts }: Picked): boolean => facts.center !== undefined && facts.direction !== undefined && facts.kind === (kind === 'face' ? 'cylinder' : 'circle')
const isFlat = ({ kind, facts }: Picked): boolean => kind === 'face' && facts.kind === 'plane' && facts.direction !== undefined

/**
 * How far the second thing has to move to meet the first: round ones share an axis, flat ones lie in
 * one plane. A text says why it can't be done.
 */
export function bringTogether(first: Picked, second: Picked): Vec3 | string {
  if (first.part === second.part) return 'Pick something on two different parts.'
  const direction = new Vector3(...(first.facts.direction ?? [0, 0, 0]))
  const other = new Vector3(...(second.facts.direction ?? [0, 0, 0]))
  if (!((isRound(first) && isRound(second)) || (isFlat(first) && isFlat(second)))) {
    return 'Pick two flat faces, or two round faces or edges.'
  }
  if (direction.clone().cross(other).length() > 1e-4) return 'These point in different directions. Turn one of the parts first.'
  if (isFlat(first)) {
    const gap = new Vector3(...first.facts.middle).sub(new Vector3(...second.facts.middle)).dot(direction)
    return direction.multiplyScalar(gap).toArray()
  }
  const way = new Vector3(...(first.facts.center ?? [0, 0, 0])).sub(new Vector3(...(second.facts.center ?? [0, 0, 0])))
  // Two circles also end up at the same height. A cylinder has no height to match.
  if (first.kind === 'edge' && second.kind === 'edge') return way.toArray()
  return way.addScaledVector(direction, -way.dot(direction)).toArray()
}

const boxOf = ({ min, max }: Pick<CadBody, 'min' | 'max'>): Box3 => new Box3(new Vector3(...min), new Vector3(...max))

export function wholeBox(bodies: Pick<CadBody, 'min' | 'max'>[]): Box3 {
  return bodies.reduce((sum, body) => sum.union(boxOf(body)), new Box3())
}

/** How far each part goes in a full exploded view. */
export function explodeParts(bodies: Pick<CadBody, 'id' | 'min' | 'max'>[]): Shifts {
  if (bodies.length < 2) return {}
  const { shifts } = separate(new Map(bodies.map((body) => [body.id, boxOf(body)])), null, 1, new Vector3(0, 0, 1))
  return Object.fromEntries([...shifts].map(([id, shift]) => [id, shift.toArray()]))
}
export const scaleShifts = (shifts: Shifts, amount: number): Shifts =>
  Object.fromEntries(Object.entries(shifts).map(([id, [x, y, z]]) => [id, [x * amount, y * amount, z * amount]]))

/** A cut through the middle, which is what people usually want to see first. */
export function middleCut(bodies: CadBody[], axis: Cut['axis'], flip = false): Cut {
  const middle = wholeBox(bodies).getCenter(new Vector3())
  return { axis, at: bodies.length > 0 ? Math.round(middle[axis] * 100) / 100 : 0, flip }
}

/** The design as it was before a feature. A rounded edge is gone, so edges are picked from what came before. */
export const beforeFeature = (design: CadDesign, id: string | null): CadDesign => ({
  ...design,
  parts: design.parts.map((part) => {
    const at = part.features.findIndex((feature) => feature.id === id)
    return at < 0 ? part : { ...part, features: part.features.slice(0, at) }
  })
})

/** Everything that changes the bodies. Names and colours don't, so changing those needs no new build. */
export const buildKey = (design: CadDesign, cut: Cut | null): string =>
  JSON.stringify([cut, design.parts.map(({ id, position, rotation, shown, features }) => [id, position, rotation, shown, features])])
