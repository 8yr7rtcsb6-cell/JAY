import type { Vec3 } from '@shared/scene'
import type { Recording } from './recording'
import { measure } from './recording'
import { FRAME_RATE, type PlanBody, type PlanShape } from './types'
import { Quaternion, Vector3 } from 'three'

/** Set-ups that a formula can solve, so people can see how close the run comes. */
export interface Compared {
  what: string
  formula: string
  book: number
  run: number
  unit: string
}

function lowestOf(shape: PlanShape, place: (point: Vec3) => number, position: Vec3): number | null {
  switch (shape.type) {
    case 'ball':
      return place(position) - shape.radius
    case 'box': {
      const [x, y, z] = shape.half
      return Math.min(...[-x, x].flatMap((a) => [-y, y].flatMap((b) => [-z, z].map((c) => place([a, b, c])))))
    }
    default:
      return null
  }
}

/** How high the lowest point is at the start. Only for a single ball or box. */
export function heightOf({ parts, position, turn }: PlanBody): number | null {
  const [only] = parts
  if (!only || parts.length > 1) return null
  const whole = new Quaternion(...turn)
  const place = (point: Vec3): number => {
    const seen = new Vector3(...point)
    if (only.shape.type === 'box') seen.applyQuaternion(new Quaternion(...only.turn)).add(new Vector3(...only.position))
    return seen.applyQuaternion(whole).y + position[1]
  }
  return lowestOf(only.shape, place, only.position)
}

export function bookFor(recording: Recording, index: number): Compared[] {
  const { plan, impacts, summary, count } = recording
  const body = plan.bodies[index]
  if (!body || !summary || body.motion !== 'free' || plan.air) return []
  if (plan.events.some(({ what }) => what === body.id) || plan.gears.some(({ a, b }) => a === index || b === index)) return []
  const links = plan.links.filter(({ a, b }) => a === index || b === index)
  const mass = body.parts.reduce((sum, part) => sum + part.mass, 0)

  const [spring] = links
  if (links.length === 1 && spring?.kind === 'spring' && spring.a === -1 && spring.spring.damping === 0 && plan.gravity > 0) {
    // Only when it hangs straight down, or it swings as well.
    const straight = Math.hypot(spring.from[0] - spring.at[0], spring.from[2] - spring.at[2]) < 0.01 && Math.hypot(body.velocity[0], body.velocity[2], ...body.spin) === 0
    const tops: number[] = []
    for (let frame = 2; frame < count - 1; frame++) {
      const [a, b, c] = [measure(recording, index, frame - 1, 'height'), measure(recording, index, frame, 'height'), measure(recording, index, frame + 1, 'height')]
      if (b > a && b >= c && 2 * b - a - c > 1e-9) tops.push(frame + (c - a) / (2 * (2 * b - a - c)))
    }
    const [first, last] = [tops[0], tops.at(-1)]
    if (!straight || first === undefined || last === undefined || tops.length < 2 || impacts.some(({ a, b }) => a === index || b === index)) return []
    return [{ what: 'One swing up and down', formula: 'T = 2π · √(m / k)', book: 2 * Math.PI * Math.sqrt(mass / spring.spring.stiffness), run: (last - first) / (tops.length - 1) / FRAME_RATE, unit: 's' }]
  }

  if (links.length > 0 || !plan.ground || plan.gravity <= 0) return []
  const height = heightOf(body)
  const hit = impacts.find(({ a, b }) => a === index || b === index)
  if (height === null || height < 1 || !hit || (hit.a !== -1 && hit.b !== -1) || Math.hypot(...body.spin) > 0) return []
  const up = body.velocity[1]
  const speed = Math.sqrt(up * up + 2 * plan.gravity * height)
  return [
    { what: 'Time until it lands', formula: up === 0 ? 't = √(2h / g)' : 't = (v₀ + √(v₀² + 2gh)) / g', book: (up + speed) / plan.gravity, run: hit.at, unit: 's' },
    { what: 'Speed when it lands', formula: up === 0 ? 'v = √(2gh)' : 'v = √(v₀² + 2gh)', book: speed, run: hit.speed, unit: 'mm/s' }
  ]
}
