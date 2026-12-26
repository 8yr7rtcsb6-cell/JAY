import type { PathKey } from '@shared/physics'
import type { Vec3 } from '@shared/scene'

const START: PathKey = { at: 0, move: [0, 0, 0], turn: [0, 0, 0] }

/** Where a body on a timeline is. It starts and stops gently between two places. */
export function placeAt(path: PathKey[], at: number): { move: Vec3; turn: Vec3 } {
  const keys = [START, ...path]
  const next = keys.findIndex((key, index) => index > 0 && key.at > at)
  const to = keys[next]
  const from = keys[next < 0 ? keys.length - 1 : next - 1] ?? START
  if (!to || to.at <= from.at) return { move: from.move, turn: from.turn }
  const part = Math.max(0, (at - from.at) / (to.at - from.at))
  const eased = part * part * (3 - 2 * part)
  const mix = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * eased, a[1] + (b[1] - a[1]) * eased, a[2] + (b[2] - a[2]) * eased]
  return { move: mix(from.move, to.move), turn: mix(from.turn, to.turn) }
}
