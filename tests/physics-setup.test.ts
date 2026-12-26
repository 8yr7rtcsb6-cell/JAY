import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PHYSICS } from '@shared/physics'
import { DEFAULT_LIGHT } from '@shared/scene'
import { PARSERS } from '../src/main/services/collections'
import { roundUp } from '@/features/physics/Graph'
import { readPhysicsCommand } from '@/lib/physicsCommands'
import { planFor } from '@/lib/physics/plan'
import { makeLinks, withBody, withEvent } from '@/lib/physics/setup'
import { useStudio } from '@/stores/studio'

const studio = (): ReturnType<typeof useStudio.getState> => useStudio.getState()
const idOf = (index: number): string => studio().objects[index]?.id ?? ''

beforeEach(() => studio().open({ objects: [], light: DEFAULT_LIGHT }))

describe('the set-up of a project', () => {
  it('is part of undo, and goes with its object', () => {
    studio().add('box')
    studio().add('sphere')
    const [box, ball] = [idOf(0), idOf(1)]
    studio().setPhysics(withBody(studio().physics, ball, { stuff: 'steel' }))
    const links = makeLinks(studio().objects, studio().physics, 'hinge', box, ball)
    studio().setPhysics({ ...studio().physics, links })
    studio().setPhysics(withEvent(studio().physics, { id: 'e', at: 1, do: 'release', what: links[0]?.id ?? '' }))
    studio().select(ball)
    studio().remove()
    expect(studio().physics).toMatchObject({ bodies: {}, links: [], events: [] })
    studio().undo()
    expect(studio().physics.links).toHaveLength(1)
    expect(studio().physics.events).toHaveLength(1)
    studio().undo()
    studio().undo()
    studio().undo()
    expect(studio().physics).toBe(DEFAULT_PHYSICS)
    studio().redo()
    expect(studio().physics.bodies[ball]?.stuff).toBe('steel')
  })

  it('is copied with a whole mechanism, linked in the same way', () => {
    studio().add('box')
    studio().add('sphere')
    const [box, ball] = [idOf(0), idOf(1)]
    studio().setPhysics({ ...withBody(studio().physics, ball, { mass: 7 }), links: [...makeLinks(studio().objects, studio().physics, 'ball', box, ball), ...makeLinks(studio().objects, studio().physics, 'spring', null, box)] })
    studio().selectAll()
    studio().duplicate()
    const { links, bodies } = studio().physics
    expect(links).toHaveLength(4)
    expect(links[2]).toMatchObject({ a: idOf(2), b: idOf(3), at: links[0]?.at })
    expect(links[3]?.from?.[0]).toBeCloseTo((links[1]?.from?.[0] ?? 0) + 20)
    expect(bodies[idOf(3)]?.mass).toBe(7)
    expect(planFor(studio().objects, studio().physics).notes).toEqual([])
  })

  it('gives gears the hinges they need, once', () => {
    studio().add('gear')
    studio().add('gear')
    const made = makeLinks(studio().objects, studio().physics, 'gear', idOf(0), idOf(1))
    expect(made.map(({ kind }) => kind)).toEqual(['hinge', 'hinge', 'gear'])
    studio().setPhysics({ ...studio().physics, links: made })
    expect(makeLinks(studio().objects, studio().physics, 'gear', idOf(0), idOf(1)).map(({ kind }) => kind)).toEqual(['gear'])
    expect(planFor(studio().objects, studio().physics).plan.gears[0]?.ratio).toBe(-1)
  })

  it('is saved with the project and read back safely', () => {
    const project = { id: 'p', name: 'Test', updatedAt: 1, objects: [], light: DEFAULT_LIGHT }
    expect(PARSERS.projects(project)).not.toHaveProperty('physics')
    const read = PARSERS.projects({ ...project, physics: { settings: { gravity: 1.62 }, links: 'rm -rf' } })
    expect(read?.physics?.settings.gravity).toBe(1.62)
    expect(read?.physics?.links).toEqual([])
  })
})

describe('instructions for the sandbox', () => {
  it.each([
    ['JAY, run the simulation', { do: 'play' }],
    ['Please pause the simulation.', { do: 'pause' }],
    ['go back to the start', { do: 'reset' }],
    ['Set gravity to the Moon', { do: 'gravity', value: 1.62 }],
    ['use Mars gravity', { do: 'gravity', value: 3.72 }],
    ['turn off gravity', { do: 'gravity', value: 0 }],
    ['set gravity to 5,5 m/s²', { do: 'gravity', value: 5.5 }]
  ])('understands “%s”', (text, command) => expect(readPhysicsCommand(text)).toMatchObject(command))

  it.each(['run firefox', 'what is gravity?', 'why does gravity pull', 'stop', 'set gravity to 900', 'start a new project'])('leaves “%s” alone', (text) => expect(readPhysicsCommand(text)).toBeNull())
})

describe('the graph', () => {
  it.each([[0, 0], [1, 1], [1534, 2000], [0.21, 0.25], [230, 250], [1000, 1000]])('ends its scale for %d at %d', (value, end) => expect(roundUp(value)).toBeCloseTo(end))
})
