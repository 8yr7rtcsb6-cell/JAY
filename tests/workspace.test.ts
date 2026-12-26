import { beforeEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { DEFAULT_LIGHT, type SceneObject } from '@shared/scene'
import { checkTargets, parseCommands, parsePlan, parseView, MOST_COMMANDS, type WorkspaceView } from '@shared/workspace'
import { PARSERS } from '../src/main/services/collections'
import { parseAssistantRequest } from '../src/main/ipc/validate'
import { boxOf } from '@/features/stage/bounds'
import { mayBeBuilding } from '@/lib/buildRequest'
import { runInWorkspace, runStageCommand } from '@/lib/runStageCommand'
import { describe as describeScene } from '@/lib/workspaceView'
import { useStudio } from '@/stores/studio'

const studio = (): ReturnType<typeof useStudio.getState> => useStudio.getState()
beforeEach(() => studio().open({ objects: [], light: DEFAULT_LIGHT }))

const named = (name: string): SceneObject => {
  const found = studio().objects.find((object) => object.name === name)
  if (!found) throw new Error(`No ${name} among ${studio().objects.map((object) => object.name).join()}`)
  return found
}
const round = (value: number): number => Math.round(value * 100) / 100 + 0
const box = (...names: string[]) => boxOf(studio().objects, names.map((name) => named(name).id))
const size = (...names: string[]): number[] => box(...names).getSize(new Vector3()).toArray().map(round)
const middle = (...names: string[]): number[] => box(...names).getCenter(new Vector3()).toArray().map(round)
const bottom = (...names: string[]): number => round(box(...names).min.y)

interface Wish { width?: number; height?: number; depth?: number; x?: number; z?: number; bottom?: number; [field: string]: unknown }
const make = ({ width, height, depth, x, z, bottom, ...rest }: Wish) => ({
  do: 'create', size: [width ?? null, height ?? null, depth ?? null], place: [x ?? null, bottom ?? null, z ?? null], ...rest
})

describe('checking commands', () => {
  const create = make({ shape: 'box' })
  it.each<[string, unknown]>([
    ['code instead of data', 'scene.add(new Mesh())'],
    ['no commands', []],
    ['an unknown verb', [{ do: 'eval', code: 'process.exit()' }]],
    ['a verb from the prototype', [{ do: 'constructor' }]],
    ['an unknown field', [{ ...create, script: 'alert(1)' }]],
    ['a field from the prototype', [JSON.parse('{"do":"delete","what":["o1"],"__proto__":{"x":1}}')]],
    ['an unknown shape', [{ ...create, shape: 'mesh' }]],
    ['a formula', [{ ...create, size: ['20 * 2', null, null] }]],
    ['a huge size', [{ ...create, size: [1e9, 1, 1] }]],
    ['no size at all', [{ ...create, size: [0, 1, 1] }]],
    ['not a number', [{ ...create, place: [NaN, 0, 0] }]],
    ['a colour that is something else', [{ ...create, color: 'url(https://example.com)' }]],
    ['a very long name', [{ ...create, name: 'a'.repeat(500) }]],
    ['too many commands', Array(MOST_COMMANDS + 1).fill(create)],
    ['a ref that means something else', [{ ...create, ref: 'all' }]],
    ['the same ref twice', [{ ...create, ref: 'n1' }, { ...create, ref: 'n1' }]],
    ['half a turn', [{ ...create, axis: 'x' }]],
    ['a size and a factor', [{ do: 'resize', what: ['o1'], factor: 2, height: 5 }]],
    ['a place and a distance', [{ do: 'move', what: ['o1'], x: 2, dx: 5 }]],
    ['nothing to change', [{ do: 'paint', what: ['o1'] }]],
    ['no target', [{ do: 'delete', what: [] }]],
    ['endless copies', [{ do: 'copy', what: ['o1'], count: 1e6 }]]
  ])('refuses %s', (_, commands) => expect(() => parseCommands(commands)).toThrow())

  it('keeps only what it knows, and reads colour names', () => {
    expect(parseCommands([{ ...create, color: 'Blue', name: ' My\n\u202ebox ', opacity: null }])).toEqual([
      make({ shape: 'box', color: '#5b8cff', name: 'My box' })
    ])
  })

  it('notices targets that are not there', () => {
    const view: WorkspaceView = { more: 0, objects: [{ ref: 'o1', name: 'Box', kind: 'box', size: null, x: 0, z: 0, bottom: 0 }] }
    const check = (commands: unknown): void => checkTargets(parseCommands(commands), view)
    expect(() => check([{ do: 'delete', what: ['o2'] }])).toThrow('no "o2"')
    expect(() => check([{ do: 'delete', what: ['selected'] }])).toThrow('nothing is selected')
    expect(() => check([{ do: 'group', what: ['new'] }])).toThrow()
    expect(() => check([{ ...create, ref: 'n1' }, { do: 'group', what: ['n1', 'o1'] }])).not.toThrow()
  })

  it('reads a plan, and checks a scene that arrives from the window', () => {
    expect(parsePlan({ answer: 'chat', commands: [{ do: 'nonsense' }] })).toEqual({ answer: 'chat' })
    expect(() => parsePlan({ answer: 'build' })).toThrow()
    expect(() => parseView({ objects: [{ ref: 'o1' }], more: 0 })).toThrow()
    const request = { requestId: 'r', turns: [{ role: 'user', content: 'x' }] }
    expect(() => parseAssistantRequest({ ...request, workspace: { objects: 'all' } })).toThrow()
    runInWorkspace([create])
    const { view } = describeScene(studio().objects, studio().selectedIds)
    expect(parseAssistantRequest({ ...request, workspace: view }).workspace).toEqual(view)
  })
})

describe('making and changing', () => {
  it('creates with exact sizes, places, colours and finishes, as one step to undo', () => {
    const report = runInWorkspace([
      make({ shape: 'cylinder', name: 'Leg', width: 10, height: 40, x: 30, z: -20 }),
      make({ shape: 'box', name: 'Top', width: 100, height: 5, depth: 60, x: 0, z: 0, bottom: 40, color: '#8b4513', finish: 'glass' }),
      { do: 'group', what: ['new'], name: 'Table' }
    ])
    expect(size('Leg')).toEqual([10, 40, 10])
    expect(middle('Leg')).toEqual([30, 20, -20])
    expect(size('Top')).toEqual([100, 5, 60])
    expect(bottom('Top')).toBe(40)
    expect(named('Top')).toMatchObject({ color: '#8b4513', opacity: 0.35, parentId: named('Table').id })
    expect(studio().selectedIds).toEqual([named('Table').id])
    expect(report).toContain('Created 2 objects: Leg and Top.')
    studio().undo()
    expect(studio().objects).toEqual([])
  })

  it('puts a new build beside what stands in the middle, but leaves one that rests on it', () => {
    const stool = (bottom: number, name: string) => [
      make({ shape: 'box', name: `${name} seat`, width: 40, height: 5, depth: 40, x: 0, z: 0, bottom: bottom + 30 }),
      make({ shape: 'box', name: `${name} leg`, width: 5, height: 30, depth: 5, x: 0, z: 0, bottom }),
      { do: 'group', what: ['new'], name }
    ]
    runInWorkspace([make({ shape: 'box', name: 'Block', width: 30, height: 50, depth: 30, x: 0, z: 0 })])
    expect(runInWorkspace(stool(0, 'Stool'))).toContain('stands beside the rest')
    expect(box('Stool').intersectsBox(box('Block'))).toBe(false)
    expect(bottom('Stool')).toBe(0)
    expect(runInWorkspace(stool(50, 'Perch'))).not.toContain('beside')
    expect(middle('Perch')).toEqual([0, 67.5, 0])
  })

  it('changes nothing at all when one command can’t be done', () => {
    runInWorkspace([make({ shape: 'box' })])
    const before = studio().objects
    const steps = studio().past.length
    expect(() => runInWorkspace([{ do: 'paint', what: ['all'], color: 'red' }, { do: 'ungroup', what: ['all'] }])).toThrow('isn’t a group')
    const far = Array(8).fill({ do: 'move', what: ['all'], dx: 2000 })
    expect(() => runInWorkspace(far)).toThrow('too far away')
    expect(() => runInWorkspace([{ do: 'resize', what: ['all'], factor: 100 }, { do: 'resize', what: ['all'], factor: 100 }])).toThrow('too large')
    expect(() => runInWorkspace([{ do: 'copy', what: ['all'], count: 50 }, { do: 'copy', what: ['new'], count: 50 }])).toThrow('more than')
    expect(studio().objects).toBe(before)
    expect(studio().past).toHaveLength(steps)
  })

  it('resizes one side, keeps round things round and stays on the floor', () => {
    runInWorkspace([make({ shape: 'cylinder', name: 'Can', x: 10, z: 10 })])
    runInWorkspace([{ do: 'resize', what: ['selected'], height: 50 }])
    expect([size('Can'), middle('Can')]).toEqual([[20, 50, 20], [10, 25, 10]])
    runInWorkspace([{ do: 'resize', what: ['selected'], width: 30 }])
    expect(size('Can')).toEqual([30, 50, 30])
    runInWorkspace([{ do: 'resize', what: ['selected'], factor: 2 }])
    expect([size('Can'), bottom('Can')]).toEqual([[60, 100, 60], 0])
    runInWorkspace([make({ shape: 'sphere', name: 'Ball' }), { do: 'resize', what: ['new'], height: 50 }])
    expect(size('Ball')).toEqual([50, 50, 50])
  })

  it('means the height people see, also for something that lies down', () => {
    runInWorkspace([make({ shape: 'cylinder', name: 'Wheel', width: 40, height: 10, axis: 'x', degrees: 90 })])
    expect([size('Wheel'), bottom('Wheel')]).toEqual([[40, 40, 10], 0])
    runInWorkspace([{ do: 'resize', what: ['selected'], height: 60 }])
    expect([size('Wheel'), bottom('Wheel')]).toEqual([[60, 60, 10], 0])
    // Turned by an odd angle, the sides are the object's own.
    runInWorkspace([make({ shape: 'box', name: 'Bar', axis: 'z', degrees: 30 })])
    runInWorkspace([{ do: 'resize', what: ['selected'], width: 80 }])
    expect(named('Bar').scale.map(round)).toEqual([4, 1, 1])
    expect(bottom('Bar')).toBe(0)
  })

  it('resizes a group with everything in it', () => {
    runInWorkspace([
      make({ shape: 'box', name: 'A', x: 0, z: 0 }),
      make({ shape: 'box', name: 'B', x: 20, z: 0 }),
      { do: 'group', what: ['new'], name: 'Pair' },
      { do: 'resize', what: ['new'], width: 80, proportional: true }
    ])
    expect([size('Pair'), size('A'), middle('Pair')]).toEqual([[80, 40, 40], [40, 40, 40], [10, 20, 0]])
  })

  it('arranges without overlaps', () => {
    const shapes = ['box', 'gear', 'cone', 'sphere', 'tube', 'dome']
    for (const layout of ['row', 'stack', 'grid', 'circle']) {
      studio().open({ objects: [], light: DEFAULT_LIGHT })
      runInWorkspace([...shapes.map((shape) => (make({ shape }))), { do: 'arrange', what: ['new'], layout }])
      const boxes = studio().objects.map(({ id }) => boxOf(studio().objects, [id]).expandByScalar(-0.01))
      for (const [index, one] of boxes.entries()) expect(boxes.slice(index + 1).some((other) => one.intersectsBox(other)), layout).toBe(false)
    }
  })

  it('finds free places for large objects', () => {
    runInWorkspace([make({ shape: 'box', width: 150, depth: 150 }), make({ shape: 'box', name: 'Second', width: 90 }), make({ shape: 'cone', name: 'Third' })])
    expect(box('Box 1').intersectsBox(box('Second'))).toBe(false)
    expect(box('Third').intersectsBox(box('Second'))).toBe(false)
  })
})

describe('assembling and exploded views', () => {
  const tower = (): void => {
    runInWorkspace([
      make({ shape: 'cylinder', name: 'Rod', width: 8, height: 60 }),
      make({ shape: 'box', name: 'Base', width: 60, depth: 60, height: 10 }),
      make({ shape: 'gear', name: 'Cog' })
    ])
  }

  it('stacks loose parts with the widest at the bottom', () => {
    tower()
    const report = runInWorkspace([{ do: 'assemble', what: ['all'] }])
    expect(report).toContain('Assembly 1')
    expect([bottom('Base'), bottom('Cog'), bottom('Rod')]).toEqual([0, 10, 18])
    expect(middle('Rod')[0]).toBe(middle('Base')[0])
    expect(() => runInWorkspace([{ do: 'explode', what: ['selected'] }, { do: 'assemble', what: ['selected'] }])).not.toThrow()
  })

  it('takes parts apart, keeps them that way in a saved project, and puts them back exactly', () => {
    tower()
    runInWorkspace([{ do: 'assemble', what: ['all'] }])
    const together = studio().objects
    runInWorkspace([{ do: 'explode', what: ['selected'] }])
    const parts = ['Base', 'Cog', 'Rod'].map((name) => box(name))
    for (const [index, part] of parts.entries()) expect(parts.slice(index + 1).some((other) => part.intersectsBox(other))).toBe(false)
    expect(bottom('Base')).toBeGreaterThanOrEqual(0)

    const saved: unknown = JSON.parse(JSON.stringify({ id: 'p', name: 'p', updatedAt: 1, objects: studio().objects, light: DEFAULT_LIGHT }))
    const opened = PARSERS.projects(saved)
    if (!opened) throw new Error('Not opened')
    studio().open(opened)
    runInWorkspace([{ do: 'collapse', what: ['all'] }])
    // JSON knows no minus zero.
    expect(JSON.stringify(studio().objects.map(({ position, rotation, scale }) => [position, rotation, scale]))).toBe(
      JSON.stringify(together.map(({ position, rotation, scale }) => [position, rotation, scale]))
    )
    expect(studio().objects.some(({ home }) => home)).toBe(false)
  })

  it('separates parts that share a middle, and refuses a single piece', () => {
    runInWorkspace([make({ shape: 'tube', name: 'Sleeve', x: 0, z: 0 }), make({ shape: 'cylinder', name: 'Pin', width: 10, x: 0, z: 0 })])
    runInWorkspace([{ do: 'explode', what: ['new'] }].map(() => ({ do: 'explode', what: ['all'] })))
    expect(box('Sleeve').intersectsBox(box('Pin'))).toBe(false)
    expect(() => runInWorkspace([{ do: 'explode', what: [named('Pin').id] }])).toThrow('single piece')
  })
})

describe('the example sentences', () => {
  it('work without an AI model', async () => {
    const say = (text: string): Promise<string | null> => runStageCommand(text)
    expect(await say('JAY, create a metallic blue sphere.')).toBe('Created Blue sphere, 24 mm across.')
    expect(named('Blue sphere')).toMatchObject({ color: '#5b8cff', metalness: 1 })
    await say('Create a cylinder')
    expect(await say('Make this cylinder 50 millimetres tall.')).toBe('Cylinder 1 is now 50 mm tall and 20 mm across.')
    expect(await say('Rotate this object 90 degrees.')).toBe('Turned Cylinder 1 by 90°.')
    expect(await say('Make this object twice as large.')).toBe('Cylinder 1 is now 100 mm tall and 40 mm across.')
    expect(size('Blue sphere')).toEqual([24, 24, 24])
    await say('Select everything')
    expect(await say('Assemble these components.')).toContain('Assembled 2 parts into Assembly 1')
    expect(await say('Show me an exploded view.')).toContain('Exploded view of Assembly 1')
    expect(await say('Put it back together')).toBe('Assembly 1 is back together.')
    expect(await say('Make it 9000 mm tall')).toContain('I changed nothing')
    for (let step = 0; step < 8; step++) await say('Undo')
    expect(studio().objects).toEqual([])
  })
})

describe('telling instructions from questions', () => {
  const objects = [{ name: 'Oak table 2' }]
  it.each(['Build a table with four legs that are 80 mm tall', 'Move the oak table next to the cone', 'Can you make the cube look like wood?', 'I want a red box on top of the sphere'])(
    'sends “%s” to the planner',
    (text) => expect(mayBeBuilding(text, objects, false)).toBe(true)
  )
  it.each(['Create a React component', 'Build a list of the parts I need', 'Why is the cube blue?', 'What is a gear ratio?', 'Make a box plot in Python', 'Give me ideas for a birthday', 'Set a reminder', 'Draw the conclusion'])(
    'leaves “%s” alone',
    (text) => expect(mayBeBuilding(text, objects, false)).toBe(false)
  )
  it('needs less in Studio', () => {
    expect(mayBeBuilding('Build a snowman', [], true)).toBe(true)
    expect(mayBeBuilding('Build a snowman', [], false)).toBe(false)
  })
})
