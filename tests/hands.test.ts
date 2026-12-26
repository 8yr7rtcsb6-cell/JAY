import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { HandCalibration } from '@shared/hands'
import { parseSettingsPatch } from '../src/main/ipc/validate'
import { mayLoad } from '../src/main/window'
import { placeOn } from '../src/renderer/src/features/hands/drawHands'
import { createCalibration, type CalibrationState } from '../src/renderer/src/lib/hands/calibration'
import { createGestureReader } from '../src/renderer/src/lib/hands/gestures'
import { shapeOf } from '../src/renderer/src/lib/hands/shape'
import { createSmoother } from '../src/renderer/src/lib/hands/smoothing'
import type { Reading, TrackedHand } from '../src/renderer/src/lib/hands/types'
import saved from './fixtures/hands.json'

vi.mock('electron', () => ({ BrowserWindow: class {}, shell: {}, systemPreferences: {} }))

/**
 * Joints that MediaPipe really found: in its own test photos, and in renderings of a posed 3D hand
 * (`rig_`). The photos show what people do, the renderings have a known angle.
 */
type Name = keyof typeof saved
function hands(name: Name): TrackedHand[] {
  const points = (list: number[][]): TrackedHand['points'] => list.map(([x = 0, y = 0, z = 0]) => ({ x, y, z }))
  return saved[name].map((hand) => ({
    side: hand.side === 'left' ? 'left' : 'right',
    points: points(hand.points),
    world: points(hand.world)
  }))
}

const FRAME = 33
const USUAL = { sensitivity: 0.5, calibration: null }

/** Shows each scene for `frames` pictures and returns what was read at the end of each. */
function watch(scenes: TrackedHand[][], frames = 8, tuning: Parameters<ReturnType<typeof createGestureReader>>[3] = USUAL): Reading[] {
  const read = createGestureReader()
  let at = 0
  return scenes.map((scene) => {
    let reading: Reading = { hands: [], pair: null }
    for (let frame = 0; frame < frames; frame++) reading = read(scene, (at += FRAME), 16 / 9, tuning)
    return reading
  })
}
const see = (name: Name): Reading => watch([hands(name)])[0] ?? { hands: [], pair: null }

describe('gestures', () => {
  it.each<[Name, string | null]>([
    ['pointing_up', 'point'],
    ['pointing_up_rotated', 'point'],
    ['rig_point', 'point'],
    ['rig_palm', 'palm'],
    ['rig_pinch', 'pinch'],
    ['fist', null],
    ['rig_fist', null],
    ['thumb_up', null],
    ['victory', null]
  ])('reads %s as %s', (name, pose) => {
    expect(see(name).hands.map((hand) => hand.pose)).toEqual([pose])
  })

  it('tells where someone points, from their own view', () => {
    expect(see('pointing_up').hands[0]?.direction).toBe('up')
    // To the right of the picture is the person's left.
    expect(see('pointing_up_rotated').hands[0]?.direction).toBe('left')
  })

  it('keeps left and right apart, and reads both palms', () => {
    const { hands: read, pair } = see('rig_palms')
    expect(read.map(({ side, pose }) => `${side} ${pose}`)).toEqual(['left palm', 'right palm'])
    expect(pair).toEqual({ kind: 'palms' })
  })

  it('measures the turn of the wrist', () => {
    const roll = (name: Name): number => see(name).hands[0]?.roll ?? NaN
    expect(Math.abs(roll('rig_palm'))).toBeLessThan(15)
    expect(Math.abs(roll('fist'))).toBeLessThan(30)
    // The hand was really turned by 63° each way.
    expect(roll('rig_turned') - roll('rig_turned_back')).toBeGreaterThan(60)
  })

  it('notices turning in both directions and when it ends', () => {
    const [, there] = watch([hands('rig_palm'), hands('rig_turned')], 4)
    expect(there?.hands[0]?.turning).toBe(1)
    const [, , still] = watch([hands('rig_palm'), hands('rig_turned'), hands('rig_turned')], 10)
    expect(still?.hands[0]?.turning).toBe(0)
    const [, back] = watch([hands('rig_turned'), hands('rig_palm')], 4)
    expect(back?.hands[0]?.turning).toBe(-1)
  })

  it('measures stretching and turning something held with both hands', () => {
    const wide = hands('rig_stretched')
    const move = (list: TrackedHand[], change: (x: number) => number): TrackedHand[] =>
      list.map((hand) => ({ ...hand, points: hand.points.map((point) => ({ ...point, x: change(point.x) })) }))
    const near = move(wide, (x) => 0.5 + (x - 0.5) / 2)
    const [start, stretched, tilted] = watch([near, wide, hands('rig_tilted')])
    expect(start?.pair).toEqual({ kind: 'hold', scale: 1, angle: 0 })
    expect(stretched?.pair).toMatchObject({ kind: 'hold' })
    if (stretched?.pair?.kind === 'hold') expect(stretched.pair.scale).toBeCloseTo(2, 1)
    // Turned by half a radian in the rendering.
    if (tilted?.pair?.kind === 'hold') expect(Math.abs(tilted.pair.angle)).toBeGreaterThan(20)
    else expect.fail('the hold was lost')
  })

  it('starts a new hold after letting go', () => {
    const [, , again] = watch([hands('rig_stretched'), hands('rig_palms'), hands('rig_tilted')])
    expect(again?.pair).toEqual({ kind: 'hold', scale: 1, angle: 0 })
  })

  it('ignores a pose that only flashes by', () => {
    const read = createGestureReader()
    let at = 0
    for (let frame = 0; frame < 8; frame++) read(hands('rig_palm'), (at += FRAME), 1, USUAL)
    expect(read(hands('rig_fist'), (at += FRAME), 1, USUAL).hands[0]?.pose).toBe('palm')
  })

  it('needs a tighter pinch when it is less sensitive', () => {
    const [loose] = hands('rig_hold') // The fingers are still closing.
    if (!loose) return expect.fail('no hand')
    const pose = (sensitivity: number): unknown => watch([[loose]], 12, { sensitivity, calibration: null })[0]?.hands[0]?.pose
    expect(pose(1)).toBe('pinch')
    expect(pose(0)).not.toBe('pinch')
  })
})

describe('calibration', () => {
  let now = 0
  /** Holds a pose for this many milliseconds, seen `rate` times a second. */
  const step = (run: ReturnType<typeof createCalibration>, name: Name, time: number, rate = 30): CalibrationState => {
    const [hand] = hands(name)
    let state: CalibrationState = { step: 'palm', progress: 0, result: null }
    for (const end = now + time; now < end; now += 1000 / rate) if (hand) state = run(shapeOf(hand), hand.side, now)
    return state
  }

  it('measures the hand in three poses', () => {
    const run = createCalibration()
    expect(step(run, 'rig_palm', 1040)).toMatchObject({ step: 'pinch' })
    expect(step(run, 'rig_pinch', 1040).step).toBe('fist')
    const { result } = step(run, 'rig_fist', 1010)
    expect(result?.pinchClosed).toBeLessThan(0.3)
    expect(result?.pinchOpen).toBeGreaterThan(0.6)
    expect(parseSettingsPatch({ hands: { calibration: result } }).hands?.calibration).toEqual(result)

    const read = watch([hands('rig_palm'), hands('rig_pinch'), hands('rig_point')], 8, { sensitivity: 0.5, calibration: result })
    expect(read.map((reading) => reading.hands[0]?.pose)).toEqual(['palm', 'pinch', 'point'])
    expect(read[0]?.hands[0]?.roll).toBeCloseTo(0, 3)
  })

  it('waits for the right pose, and starts the step over when the hand leaves', () => {
    const run = createCalibration()
    expect(step(run, 'rig_fist', 2000)).toMatchObject({ step: 'palm', progress: 0 })
    expect(step(run, 'rig_palm', 500).progress).toBeGreaterThan(0.4)
    // One missed picture is fine, a hand that left is not.
    expect(run(null, 'right', (now += 33)).progress).toBeGreaterThan(0.4)
    expect(run(null, 'right', (now += 400)).progress).toBe(0)
    step(run, 'rig_palm', 1040)
    expect(step(run, 'rig_palm', 2000)).toMatchObject({ step: 'pinch', progress: 0 })
  })

  it('wants the hand to be still', () => {
    const run = createCalibration()
    const [palm] = hands('rig_palm')
    const [turned] = hands('rig_turned_back')
    for (let frame = 0; frame < 90; frame++) {
      const hand = Math.floor(frame / 15) % 2 ? turned : palm
      if (hand) expect(run(shapeOf(hand), 'right', (now += 33)).step).toBe('palm')
    }
  })

  it('takes no longer on a slow computer', () => {
    const run = createCalibration()
    expect(step(run, 'rig_palm', 1300, 8).step).toBe('pinch')
  })
})

describe('smoothing', () => {
  const still = hands('rig_palm')
  /** The same tremble every time, about 2 pixels in a picture 640 wide. */
  const tremble = (frame: number): TrackedHand[] =>
    still.map((hand) => ({ ...hand, points: hand.points.map((point) => ({ ...point, x: point.x + (frame % 2 ? 0.003 : 0) })) }))
  const tipX = (list: TrackedHand[]): number => list[0]?.points[8]?.x ?? NaN

  function wobble(amount: number): number {
    const smooth = createSmoother()
    const seen = Array.from({ length: 40 }, (_, frame) => tipX(smooth(tremble(frame), frame * FRAME, amount))).slice(20)
    return Math.max(...seen) - Math.min(...seen)
  }

  it('calms trembling, more so when asked to', () => {
    expect(wobble(0)).toBeCloseTo(0.003, 6)
    expect(wobble(0.5)).toBeLessThan(0.0018)
    expect(wobble(1)).toBeLessThan(wobble(0.5))
  })

  it('keeps up with a quick movement', () => {
    const smooth = createSmoother()
    const moved = (by: number): TrackedHand[] =>
      still.map((hand) => ({ ...hand, points: hand.points.map((point) => ({ ...point, x: point.x + by })) }))
    let shown = 0
    // Half the picture in half a second. It may trail by 20 ms, which is 2% of the picture.
    for (let frame = 0; frame <= 15; frame++) shown = tipX(smooth(moved(frame / 30), frame * FRAME, 0.5))
    expect(tipX(moved(0.5)) - shown).toBeLessThan(0.02)
  })

  it('starts afresh when a hand comes back somewhere else', () => {
    const smooth = createSmoother()
    smooth(still, 0, 1)
    const elsewhere = hands('rig_point')
    expect(smooth(elsewhere, 1000, 1)).toEqual(elsewhere)
  })
})

describe('skeleton', () => {
  const view = { width: 400, height: 400, videoWidth: 1600, videoHeight: 800 }

  it('lies on the picture, filled or whole, mirrored or not', () => {
    const at = (whole: boolean, mirrored: boolean): number[] => placeOn({ ...view, whole, mirrored })({ x: 0.25, y: 0 })
    expect(at(false, false)).toEqual([0, 0])
    expect(at(false, true)).toEqual([400, 0])
    expect(at(true, false)).toEqual([100, 100])
    expect(at(true, true)).toEqual([300, 100])
  })
})

describe('hand settings', () => {
  const good: HandCalibration = { pinchOpen: 0.8, pinchClosed: 0.2, straight: [1, 1, 1, 1], curled: [0.4, 0.4, 0.4, 0.4], roll: 5 }

  it('keeps sensible values only', () => {
    const { hands: read } = parseSettingsPatch({ hands: { enabled: true, smoothing: 7, sensitivity: 0.3, detection: 0.01, tracking: 'x' } })
    expect(read).toMatchObject({ enabled: true, sensitivity: 0.3, tracking: 0.5, calibration: null })
    expect(read?.smoothing).toBeLessThanOrEqual(1)
    expect(read?.detection).toBeGreaterThanOrEqual(0.2)
    expect(DEFAULT_SETTINGS.hands.enabled).toBe(false)
  })

  it.each([
    { ...good, pinchClosed: 0.8 },
    { ...good, straight: [1, 1, 1] },
    { ...good, curled: [0.4, 1, 0.4, 0.4] },
    { ...good, roll: 'x' },
    { ...good, pinchOpen: Infinity }
  ])('drops a calibration that makes no sense: %j', (calibration) => {
    expect(parseSettingsPatch({ hands: { calibration } }).hands?.calibration).toBeNull()
  })
})

describe('staying on this computer', () => {
  it('uses a MediaPipe without telemetry', () => {
    // From 1.0.0 on, MediaPipe reports usage to Google and has no switch for it. See CLAUDE.md.
    const code = readFileSync('node_modules/@mediapipe/tasks-vision/vision_bundle.mjs', 'utf8')
    expect(code).not.toMatch(/https?:\/\//)
    const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> }
    expect(devDependencies['@mediapipe/tasks-vision']).toBe('0.10.35')
  })

  it('comes with the model it says it does', () => {
    const hash = createHash('sha256').update(readFileSync('resources/hands/hand_landmarker.task')).digest('hex')
    expect(readFileSync('resources/hands/NOTICE.md', 'utf8')).toContain(hash)
  })

  it('lets the window load nothing from the network', () => {
    expect(mayLoad('jay-app://window/index.html', undefined)).toBe(true)
    expect(mayLoad('data:image/png;base64,AA==', undefined)).toBe(true)
    for (const url of ['file:///etc/passwd', 'jay-app://elsewhere/index.html', 'https://odml.pa.googleapis.com/v1/log', 'http://127.0.0.1:11434/api/tags', 'wss://example.com']) {
      expect(mayLoad(url, undefined)).toBe(false)
      expect(mayLoad(url, 'http://localhost:5173')).toBe(false)
    }
    expect(mayLoad('http://localhost:5173/src/main.tsx', 'http://localhost:5173')).toBe(true)
    expect(mayLoad('ws://localhost:5173/', 'http://localhost:5173')).toBe(true)
  })
})
