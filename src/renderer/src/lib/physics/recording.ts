import { Quaternion, Vector3 } from 'three'
import { EDUCATIONAL, type Physics } from '@shared/physics'
import { FRAME_RATE, VALUES, type Chunk, type Impact, type Plan, type Summary } from './types'

/** A calculated run. It grows while the calculation goes on. */
export interface Recording {
  plan: Plan
  frames: Float32Array
  /** Frames that are there already. */
  count: number
  impacts: Impact[]
  /** Null while it is still being calculated. */
  summary: Summary | null
}

export const lastFrame = (seconds: number): number => Math.round(seconds * FRAME_RATE)

export const emptyRecording = (plan: Plan): Recording => ({
  plan,
  frames: new Float32Array((lastFrame(plan.seconds) + 1) * plan.bodies.length * VALUES),
  count: 0,
  impacts: [],
  summary: null
})

/** The frames are filled in place, because copying them for every piece would take longer than the calculation. */
export function extend(recording: Recording, { from, count, frames, impacts }: Chunk): Recording {
  recording.frames.set(frames, from * recording.plan.bodies.length * VALUES)
  return { ...recording, count: from + count, impacts: impacts.length > 0 ? [...recording.impacts, ...impacts] : recording.impacts }
}

/** Seconds that can be shown so far. */
export const endOf = ({ count }: Recording): number => Math.max(0, count - 1) / FRAME_RATE

export interface Pose {
  position: Vector3
  turn: Quaternion
}

/** Where a body is, also between two frames, so slow motion is smooth. */
export function poseAt({ frames, count, plan }: Recording, body: number, time: number, into: Pose): Pose {
  const place = Math.min(Math.max(0, count - 1), Math.max(0, time * FRAME_RATE))
  const first = Math.floor(place)
  const at = (first * plan.bodies.length + body) * VALUES
  const next = first + 1 < count ? at + plan.bodies.length * VALUES : at
  const part = place - first
  const read = (index: number): number => frames[index] ?? 0
  into.position.set(read(at), read(at + 1), read(at + 2)).lerp(SPARE.position.set(read(next), read(next + 1), read(next + 2)), part)
  into.turn.set(read(at + 3), read(at + 4), read(at + 5), read(at + 6)).slerp(SPARE.turn.set(read(next + 3), read(next + 4), read(next + 5), read(next + 6)), part)
  return into
}
const SPARE: Pose = { position: new Vector3(), turn: new Quaternion() }

export const newPose = (): Pose => ({ position: new Vector3(), turn: new Quaternion() })

export const MEASURES = {
  speed: { label: 'Speed', unit: 'mm/s' },
  height: { label: 'Height', unit: 'mm' },
  spin: { label: 'Turning', unit: 'rpm' },
  energy: { label: 'Energy', unit: 'mJ' }
} as const
export type Measure = keyof typeof MEASURES

/** One value of a body in one frame. Height is that of its own origin. */
export function measure({ frames, plan }: Recording, body: number, frame: number, what: Measure): number {
  const at = (frame * plan.bodies.length + body) * VALUES
  const read = (index: number): number => frames[at + index] ?? 0
  switch (what) {
    case 'speed':
      return Math.hypot(read(7), read(8), read(9))
    case 'height':
      return read(1)
    case 'spin':
      return (Math.hypot(read(10), read(11), read(12)) * 60) / (2 * Math.PI)
    case 'energy':
      return (read(13) + read(14)) / 1e6
  }
}

/** All values as a table for a spreadsheet. The first lines say what it is, so that travels along. */
export function tableOf(recording: Recording, { settings }: Physics, project: string): string {
  const { plan, count } = recording
  const cell = (text: string): string => `"${text.replace(/"/g, '""').replace(/^([=+\-@])/, '’$1')}"`
  const rows = [
    `# ${EDUCATIONAL}`,
    '# Rigid bodies only. Don’t use these numbers to judge strength or safety.',
    `# ${project.replace(/[\r\n]+/g, ' ')}. Gravity ${settings.gravity} m/s², ${plan.rate} steps per second.`,
    ['time (s)', 'object', 'x (mm)', 'y (mm)', 'z (mm)', 'speed (mm/s)', 'turning (rpm)', 'energy (mJ)'].join(',')
  ]
  const round = (value: number): string => String(Math.round(value * 1000) / 1000)
  for (let frame = 0; frame < count; frame++) {
    plan.bodies.forEach(({ name }, body) => {
      const at = (frame * plan.bodies.length + body) * VALUES
      const place = [0, 1, 2].map((axis) => round(recording.frames[at + axis] ?? 0))
      const values = (['speed', 'spin', 'energy'] as const).map((what) => round(measure(recording, body, frame, what)))
      rows.push([round(frame / FRAME_RATE), cell(name), ...place, ...values].join(','))
    })
  }
  return `${rows.join('\n')}\n`
}
