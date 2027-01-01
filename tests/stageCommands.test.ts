import { describe, expect, it } from 'vitest'
import { readCameraRequest } from '@/lib/cameraWords'
import { readStageCommand as read, type StageCommand } from '@/lib/stageCommands'

const it_ = { type: 'it' } as const
const create = (object: Partial<Extract<StageCommand, { do: 'create' }>['object']>) =>
  ({ do: 'create', count: 1, layout: null, object: { shape: 'box', size: [null, null, null], place: [null, null, null], ...object } }) as StageCommand & { do: 'create' }
const named = (name: string) => ({ type: 'name', name }) as const

describe('reading instructions', () => {
  const cases: [string, StageCommand][] = [
    ['Move it left', { do: 'move', target: it_, direction: 'left', distance: null }],
    ['Move the chair 20 mm to the right.', { do: 'move', target: named('chair'), direction: 'right', distance: 20 }],
    ['move the red chair up by two centimeters', { do: 'move', target: named('red chair'), direction: 'up', distance: 20 }],
    ['Could you push everything back an inch, please?', { do: 'move', target: { type: 'all' }, direction: 'back', distance: 25.4 }],
    ['Lift it by 1.5 cm', { do: 'move', target: it_, direction: 'up', distance: 15 }],
    ['Bring it closer', { do: 'move', target: it_, direction: 'forward', distance: null }],
    ['Rotate it 90 degrees', { do: 'turn', target: it_, axis: 'y', degrees: 90 }],
    ['Turn the gear by forty-five degrees clockwise', { do: 'turn', target: named('gear'), axis: 'y', degrees: -45 }],
    ['Rotate the chair 30° around the x-axis', { do: 'turn', target: named('chair'), axis: 'x', degrees: 30 }],
    ['Turn it upside down', { do: 'turn', target: it_, axis: 'z', degrees: 180 }],
    ['Make it bigger', { do: 'resize', target: it_, factor: 1.25 }],
    ['Make it 50 percent bigger', { do: 'resize', target: it_, factor: 1.5 }],
    ['Shrink the chair by 50%', { do: 'resize', target: named('chair'), factor: 0.5 }],
    ['Make it three times bigger', { do: 'resize', target: it_, factor: 3 }],
    ['Double the size of the chair', { do: 'resize', target: named('chair'), factor: 2 }],
    ['Scale it to 150 percent', { do: 'resize', target: it_, factor: 1.5 }],
    ['Make it half the size', { do: 'resize', target: it_, factor: 0.5 }],
    ['Make the box red', { do: 'paint', target: named('box'), look: { color: '#ef4444' }, label: 'red' }],
    ['Make it transparent', { do: 'paint', target: it_, look: { opacity: 0.35 }, label: 'transparent' }],
    ['Put it on the floor', { do: 'ground', target: it_ }],
    ['Duplicate this', { do: 'duplicate', target: it_ }],
    ['Delete the gear', { do: 'remove', target: named('gear') }],
    ['Add a ball', create({ shape: 'sphere' })],
    ['Add the oak tree', { do: 'add', name: 'oak tree' }],
    ['JAY, create a metallic blue sphere.', create({ shape: 'sphere', color: '#5b8cff', finish: 'metal', name: 'Blue sphere' })],
    ['Create a cylinder 50 mm tall and 20 mm in diameter', create({ shape: 'cylinder', size: [20, 50, 20] })],
    ['Make a 30 x 20 x 5 mm red box called Lid', create({ shape: 'box', color: '#ef4444', name: 'Lid', size: [30, 5, 20] })],
    ['Add a sphere with a radius of 1 cm', create({ shape: 'sphere', size: [20, null, null] })],
    ['Create a 40 mm cube made of glass', create({ shape: 'box', finish: 'glass', size: [40, 40, 40] })],
    ['Build a row of five green cones', { ...create({ shape: 'cone', color: '#4ade80', name: 'Green cones' }), count: 5, layout: 'row' }],
    ['Make this cylinder 50 millimetres tall.', { do: 'size', target: named('cylinder'), sides: [{ side: 'height', length: 50 }] }],
    ['Make it 2 cm wide and 5 mm tall', { do: 'size', target: it_, sides: [{ side: 'width', length: 20 }, { side: 'height', length: 5 }] }],
    ['Set the diameter of the tube to 40 mm', { do: 'size', target: named('tube'), sides: [{ side: 'across', length: 40 }] }],
    ['Make it 10 mm shorter', { do: 'size', target: it_, sides: [{ side: 'height', length: 10, change: -1 }] }],
    ['Rotate this object 90 degrees.', { do: 'turn', target: it_, axis: 'y', degrees: 90 }],
    ['Assemble these components.', { do: 'assemble', target: it_ }],
    ['Put the parts together', { do: 'assemble', target: it_ }],
    ['Show me an exploded view.', { do: 'explode', target: it_ }],
    ['Show me an exploded view of the engine', { do: 'explode', target: named('engine') }],
    ['Take it apart', { do: 'explode', target: it_ }],
    ['Put it back together', { do: 'collapse', target: it_ }],
    ['Close the exploded view', { do: 'collapse', target: { type: 'all' } }],
    ['Make this object twice as large.', { do: 'resize', target: it_, factor: 2 }],
    ['Arrange them in a circle', { do: 'arrange', target: it_, layout: 'circle', gap: null }],
    ['Line these up 5 mm apart', { do: 'arrange', target: it_, layout: 'row', gap: 5 }],
    ['Stack everything', { do: 'arrange', target: { type: 'all' }, layout: 'stack', gap: null }],
    ['Select the wheel', { do: 'select', target: named('wheel') }],
    ['Deselect', { do: 'select', target: null }],
    ['Undo', { do: 'undo' }]
  ]
  it.each(cases)('%s', (text, command) => {
    const result = read(text)
    if (result?.do === 'resize' && command.do === 'resize') expect(result).toEqual({ ...command, factor: expect.closeTo(command.factor, 5) as number })
    else expect(result).toEqual(command)
  })

  it.each(['', 'Hello', 'What happens if I move it left?', 'Why is the sky blue?', 'Turn off the lights', 'Make me a sandwich', 'Can you explain how rotation works?', 'Make it 0 times bigger', 'Create a snowman', 'Create a box with a lid', 'Make a glass of water', 'Create a box plot', 'Build a table with four legs', 'How tall is this cylinder?', 'Create a thick ring', 'Make a 50 mm cone'])(
    'ignores “%s”',
    (text) => expect(read(text)).toBeNull()
  )
})

describe('the camera in words', () => {
  it('reads it alone, or with one more wish', () => {
    expect(readCameraRequest('Can you please activate my camera and spawn in a metal sphere?')).toEqual({ on: true, rest: 'spawn in a metal sphere' })
    expect(readCameraRequest('Hey JAY, turn on the camera')).toEqual({ on: true, rest: '' })
    expect(readCameraRequest('switch my webcam off please')).toEqual({ on: false, rest: '' })
    expect(readCameraRequest('create a red cube and then open the camera')).toEqual({ on: true, rest: 'create a red cube' })
  })

  it('never starts one because somebody talks about cameras', () => {
    for (const text of ['How do I turn on my camera?', 'why does the camera turn on', 'I told them to turn on the camera', 'don’t turn on the camera', 'turn on the camera light', 'show me the camera settings', 'is my camera on', 'start', 'what does activate the camera mean and is it safe']) expect(readCameraRequest(text), text).toBeNull()
  })

  it('spawns what it creates', () => {
    for (const text of ['spawn in a metal sphere', 'spawn a metal sphere', 'summon a metal sphere', 'create a metal sphere']) expect(read(text), text).toMatchObject({ do: 'create', count: 1, object: { shape: 'sphere', finish: 'metal' } })
  })
})
