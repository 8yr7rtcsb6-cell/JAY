import { Texture } from 'three'
import type { Model } from './model'

/** Triangles of opened models that nothing shows any more. More than this, and the oldest are closed. */
const ROOM = 2_000_000

export interface OpenModel {
  id: string
  triangles: number
  /** When it was opened or asked for. */
  at: number
}

/** Which models to close: the ones not asked for the longest, but none in use and none from the last minute. */
export function toClose(open: OpenModel[], inUse: Set<string>, now: number): string[] {
  let left = ROOM
  return open
    .filter(({ id }) => !inUse.has(id))
    .toSorted((a, b) => b.at - a.at)
    .filter(({ triangles, at }) => (left -= triangles) < 0 && now - at > 60_000)
    .map(({ id }) => id)
}

/** Gives back the graphics memory. What is still drawn is simply sent there again. */
export function release({ meshes }: Model): void {
  for (const { geometry, material } of meshes) {
    geometry.dispose()
    for (const value of Object.values(material)) if (value instanceof Texture) value.dispose()
    material.dispose()
  }
}
