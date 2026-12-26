import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { parseSettingsPatch } from '../src/main/ipc/validate'
import { createPlacer, type Snapping } from '../src/renderer/src/features/stage/placement'
import type { HandCursor } from '../src/renderer/src/lib/hands/cursor'
import { createGrabber, type Grip } from '../src/renderer/src/lib/hands/grab'
import type { HandPath } from '../src/renderer/src/stores/grab'

const FRAME = 33

function hand(x: number, y: number, rest: Partial<HandCursor> = {}): HandCursor {
  const pose = rest.pose === undefined ? 'pinch' : rest.pose
  return {
    side: 'right',
    pose,
    pinch: pose === 'pinch' ? 1 : 0,
    tip: { x, y },
    anchor: { x, y },
    roll: 0,
    closeness: 1000,
    ...rest
  }
}
const left = (x: number, y: number, rest: Partial<HandCursor> = {}): HandCursor => hand(x, y, { side: 'left', ...rest })

/** A box fills the square from 0 to 100. */
function play(selected: string | null = null): (hands: HandCursor[], frames?: number) => Grip {
  const grabber = createGrabber()
  let at = 0
  return (hands, frames = 1) => {
    let grip: Grip = { hover: null, grab: null, holding: [] }
    for (let frame = 0; frame < frames; frame++) {
      grip = grabber.step(hands, (at += FRAME), {
        pick: ({ x, y }) => (x >= 0 && x <= 100 && y >= 0 && y <= 100 ? 'box' : null),
        selected
      })
    }
    return grip
  }
}

describe('grabbing with one hand', () => {
  it('highlights what is pointed at, and a moment later nothing', () => {
    const show = play()
    expect(show([hand(50, 50, { pose: 'point' })]).hover).toBe('box')
    expect(show([hand(150, 50, { pose: 'point' })]).hover).toBe('box')
    expect(show([hand(150, 50, { pose: 'point' })], 12).hover).toBeNull()
  })

  it('moves by as much as the hand moves, and lets go with the pinch', () => {
    const show = play()
    expect(show([hand(50, 50)]).grab).toMatchObject({ id: 'box', doing: 'move', shift: { x: 0, y: 0 } })
    expect(show([hand(90, 20)]).grab?.shift).toEqual({ x: 40, y: -30 })
    expect(show([hand(90, 20, { pose: null })]).grab).toBeNull()
  })

  it('grabs nothing beside an object, also when the closed hand moves onto it', () => {
    const show = play()
    expect(show([hand(300, 50)]).grab).toBeNull()
    expect(show([hand(50, 50)]).grab).toBeNull()
  })

  it('grabs what was pointed at, although fingers move while they close', () => {
    const show = play()
    show([hand(95, 50, { pose: 'point' })])
    expect(show([hand(140, 50)]).grab?.id).toBe('box')
  })

  it('stays put while the fingers open', () => {
    const show = play()
    show([hand(50, 50)])
    show([hand(80, 50)])
    expect(show([hand(110, 90, { pinch: 0.68 })]).grab?.shift).toEqual({ x: 30, y: 0 })
  })

  it('keeps turning while the wrist slowly hides the pinch', () => {
    const show = play()
    show([hand(50, 50)])
    for (let step = 0; step <= 20; step++) show([hand(50, 50, { pose: null, pinch: 1 - step * 0.02, roll: step * 3 })])
    expect(show([hand(50, 50, { pose: null, pinch: 0.6, roll: 60 })]).grab?.turn).toBeCloseTo(90)
  })

  it('holds on while the camera misses the hand for a moment, but not for long', () => {
    const show = play()
    show([hand(50, 50)])
    expect(show([], 8).grab?.id).toBe('box')
    expect(show([hand(60, 50)]).grab?.shift.x).toBe(10)
    expect(show([], 20).grab).toBeNull()
  })

  it('ignores a slightly unsteady wrist, and turns further than the wrist', () => {
    const show = play()
    show([hand(50, 50, { roll: 5 })])
    expect(show([hand(50, 50, { roll: 13 })]).grab?.turn).toBe(0)
    expect(show([hand(50, 50, { roll: 65 })]).grab?.turn).toBeCloseTo(90)
    expect(show([hand(50, 50, { roll: -55 })]).grab?.turn).toBeCloseTo(-90)
  })
})

describe('grabbing with both hands', () => {
  it('enlarges when the hands spread and shrinks when they come together', () => {
    const show = play()
    show([hand(80, 50), left(20, 50)])
    const wide = show([hand(110, 50), left(-10, 50)]).grab
    expect(wide).toMatchObject({ doing: 'resize' })
    expect(wide?.factor).toBeCloseTo(2)
    expect(show([hand(65, 50), left(35, 50)]).grab?.factor).toBeCloseTo(0.5)
  })

  it('does not mistake coming closer to the camera for spreading', () => {
    const show = play()
    show([hand(80, 50), left(20, 50)])
    const closer = { closeness: 1500 }
    expect(show([hand(95, 50, closer), left(5, 50, closer)], 30).grab?.factor).toBeCloseTo(1, 2)
  })

  it('resizes the selected object without touching it', () => {
    const apart = [hand(500, 300), left(300, 300)]
    expect(play()(apart).grab).toBeNull()
    expect(play('box')(apart).grab?.id).toBe('box')
  })

  it('keeps place and size when a hand joins or leaves', () => {
    const show = play()
    show([hand(50, 50)])
    show([hand(90, 50)])
    show([hand(90, 50), left(30, 50)])
    show([hand(120, 50), left(0, 50)])
    const one = show([hand(120, 50), left(0, 50, { pose: null })]).grab
    expect(one).toMatchObject({ doing: 'move', shift: { x: 40, y: 0 } })
    expect(one?.factor).toBeCloseTo(2)
  })
})

describe('placing in the scene', () => {
  const camera = new PerspectiveCamera(45, 1.5, 1, 5000)
  camera.position.set(90, 85, 130)
  camera.lookAt(0, 10, 0)
  camera.updateMatrixWorld()
  const stage = { camera, width: 900, height: 600 }
  const at = (x: number, y: number, z: number): Matrix4 => new Matrix4().makeTranslation(x, y, z)
  const still = { shift: { x: 0, y: 0 }, turn: 0, factor: 1 }
  const free: Snapping = { step: null, relative: false }

  function put(change: Partial<typeof still>, path: HandPath, snapping = free, mirrored = true, parent = new Matrix4()) {
    const place = createPlacer(at(0, 10, 0), parent, 'solid', 20)
    return place({ ...still, ...change }, stage, { path, snapping, mirrored })
  }

  it.each<[HandPath, number[]]>([
    ['upright', [2]],
    ['floor', [1]],
    ['x', [1, 2]],
    ['y', [0, 2]],
    ['z', [0, 1]]
  ])('moves %s without leaving its surface or line', (path, fixed) => {
    const { position } = put({ shift: { x: 60, y: 45 } }, path)
    const from = [0, 10, 0]
    for (const axis of fixed) expect(position[axis]).toBeCloseTo(from[axis] ?? 0)
    expect(new Vector3(...position).distanceTo(new Vector3(0, 10, 0))).toBeGreaterThan(3)
  })

  it('follows the hand on screen', () => {
    const { position } = put({ shift: { x: 60, y: -45 } }, 'upright')
    const before = new Vector3(0, 10, 0).project(camera)
    const after = new Vector3(...position).project(camera)
    expect(((after.x - before.x) * 900) / 2).toBeCloseTo(60)
    expect(((after.y - before.y) * 600) / 2).toBeCloseTo(45)
  })

  it('never sends an object out of reach', () => {
    for (const path of ['upright', 'floor', 'x', 'y', 'z'] as const) {
      for (const y of [-290, 290]) {
        const { position } = put({ shift: { x: 440, y } }, path)
        for (const value of position) expect(Math.abs(value)).toBeLessThanOrEqual(300.001)
      }
    }
  })

  it('measures from where the object was grabbed, not from the last step', () => {
    const world = at(0, 10, 0)
    const place = createPlacer(world, new Matrix4(), 'solid', 20)
    const resize = (): number[] =>
      place({ ...still, factor: 2 }, stage, { path: 'upright', snapping: free, mirrored: true }).scale
    world.makeScale(2, 2, 2)
    expect(resize()[0]).toBeCloseTo(2)
  })

  it('has a largest size', () => {
    expect(put({ factor: 500 }, 'upright').scale[0]).toBeCloseTo(15)
  })

  it('snaps to the grid, to 15° and to quarter sizes', () => {
    const { position, rotation, scale } = put(
      { shift: { x: 63, y: -41 }, turn: -50, factor: 1.6 },
      'upright',
      { step: 5, relative: false }
    )
    for (const value of position) expect(Math.abs(value / 5 - Math.round(value / 5))).toBeLessThan(1e-6)
    expect((rotation[1] * 180) / Math.PI).toBeCloseTo(45)
    expect(scale[0]).toBeCloseTo(1.5)
  })

  it('does not jump between two grid places when the hand trembles', () => {
    const place = createPlacer(at(0, 10, 0), new Matrix4(), 'solid', 20)
    const options = { path: 'y', snapping: { step: 10, relative: false }, mirrored: true } as const
    const places = [-22, -26, -23, -27, -24, -26].map((y) => place({ ...still, shift: { x: 0, y } }, stage, options).position[1])
    expect(new Set(places).size).toBeLessThanOrEqual(2)
    expect(places.slice(2).every((value) => value === places[2])).toBe(true)
  })

  it('turns the way the hand is seen turning, around the locked axis', () => {
    expect(put({ turn: 40 }, 'upright', free, true).rotation[1]).toBeCloseTo((-40 * Math.PI) / 180)
    expect(put({ turn: 40 }, 'upright', free, false).rotation[1]).toBeCloseTo((40 * Math.PI) / 180)
    expect(put({ turn: 40 }, 'x', free, false).rotation[0]).toBeCloseTo((40 * Math.PI) / 180)
  })

  it('works inside a group that was moved and turned', () => {
    const parent = new Matrix4().makeRotationY(1).setPosition(30, 0, 5)
    const { position } = put({ shift: { x: 60, y: 0 } }, 'x', free, true, parent)
    const world = new Vector3(...position).applyMatrix4(parent)
    expect(world.y).toBeCloseTo(10)
    expect(world.z).toBeCloseTo(0)
    expect(world.x).toBeGreaterThan(3)
  })
})

describe('the setting', () => {
  it('is off at first, and only takes yes or no', () => {
    expect(DEFAULT_SETTINGS.hands.control).toBe(false)
    expect(parseSettingsPatch({ hands: { control: true } }).hands?.control).toBe(true)
    expect(parseSettingsPatch({ hands: { control: 'yes' } }).hands?.control).toBe(false)
  })
})
