import { describe, expect, it } from 'vitest'
import { DEFAULT_PHYSICS, restorePhysics } from '@shared/physics'
import type { SceneData } from '@shared/scene'
import { EXAMPLES } from '@/features/physics/examples'
import { bookFor } from '@/lib/physics/book'
import { simulateAll } from '@/lib/physics/engine'
import { planFor } from '@/lib/physics/plan'
import type { Recording } from '@/lib/physics/recording'
import { VALUES } from '@/lib/physics/types'

async function run({ objects, physics = DEFAULT_PHYSICS }: SceneData): Promise<Recording> {
  const { plan, notes } = planFor(objects, physics)
  expect(notes).toEqual([])
  const { frames, count, impacts, summary } = await simulateAll(plan)
  return { plan, frames, count, impacts, summary }
}
const made = async (id: string): Promise<Recording> => {
  const example = EXAMPLES.find((entry) => entry.id === id)
  if (!example) throw new Error(`No ${id}`)
  return run(example.make())
}
const value = ({ frames, plan }: Recording, name: string, seconds: number, at: number): number =>
  frames[(Math.round(seconds * 60) * plan.bodies.length + plan.bodies.findIndex((body) => body.name === name)) * VALUES + at] ?? NaN

describe('examples', () => {
  it.each(EXAMPLES.map(({ id, make }) => [id, make] as const))('%s runs, starts clean and can be saved', async (_, make) => {
    const scene = make()
    const { summary, count, plan } = await run(scene)
    expect(summary).toEqual({ overlaps: [], problem: null })
    expect(count).toBe(plan.seconds * 60 + 1)
    expect(restorePhysics(JSON.parse(JSON.stringify(scene.physics)))).toEqual(scene.physics)
  })

  it('do what they say', async () => {
    const bounce = await made('bounce')
    const [fall, speed] = bookFor(bounce, 0)
    expect(fall?.run).toBeCloseTo(fall?.book ?? 0, 1)
    expect(speed?.run).toBeCloseTo(speed?.book ?? 0, -2)

    const ramp = await made('ramp')
    expect(Math.abs(value(ramp, 'Rubber block', 3, 0) - value(ramp, 'Rubber block', 0, 0))).toBeLessThan(2)
    expect(value(ramp, 'Ice block', 1, 0)).toBeGreaterThan(value(ramp, 'Plastic block', 1, 0) + 20)

    const cradle = await made('cradle')
    expect(value(cradle, 'Ball 5', 2, 7)).toBeGreaterThan(200)
    expect(Math.abs(value(cradle, 'First ball', 2, 7))).toBeLessThan(40)

    const dominoes = await made('dominoes')
    expect(value(dominoes, 'Domino 14', 0, 1)).toBeCloseTo(20)
    expect(value(dominoes, 'Domino 14', 4, 1)).toBeLessThan(15)

    const gears = await made('gears')
    expect(value(gears, 'Big wheel', 5, 12)).toBeCloseTo(-value(gears, 'Small wheel', 5, 12) / 2, 1)

    const spring = await made('spring')
    const [swing] = bookFor(spring, 0)
    expect(swing?.run).toBeCloseTo(swing?.book ?? 0, 2)

    const crank = await made('crank')
    const places = Array.from({ length: 180 }, (_, frame) => value(crank, 'Piston', frame / 60, 0))
    expect(Math.max(...places) - Math.min(...places)).toBeCloseTo(60, 0)
  })
})
