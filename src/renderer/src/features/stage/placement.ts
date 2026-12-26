import { Matrix4, Plane, Quaternion, Raycaster, Vector2, Vector3, type Camera } from 'three'
import type { Transform } from '@shared/scene'
import type { Grab } from '@/lib/hands/grab'
import type { HandPath } from '@/stores/grab'
import { transformOf } from './tree'

/** Millimetres from the middle of the grid. Near the horizon a small movement would go very far. */
const REACH = 300
/** An axis that points at the viewer is hard to follow on screen. It never goes faster than this. */
const MOST_SPEEDUP = 4
/** A snapped value holds on to its place, or a trembling hand would make it jump. */
const STICKY = 0.65
/** Millimetres along the longest side, as wide as the grid. */
const LARGEST_SIZE = 300
const SMALLEST_FACTOR = 0.05

const AXES = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) }

export interface Snapping {
  /** Null doesn't snap. */
  step: number | null
  /** Whole steps from where it was, for groups, instead of places on the grid. */
  relative: boolean
}

export interface Stage {
  camera: Camera
  width: number
  height: number
}

interface Options {
  path: HandPath
  snapping: Snapping
  mirrored: boolean
}

/** Whether the object can be turned and resized. A lamp can't. */
export type Kind = 'solid' | 'lamp'

const settle = (value: number, step: number, origin: number, last: number): number =>
  Math.abs(value - last) < step * STICKY ? last : origin + Math.round((value - origin) / step) * step

/** Turns what hands did on the flat screen into a place, rotation and size in the scene. */
export function createPlacer(
  world: Matrix4,
  parentWorld: Matrix4,
  kind: Kind,
  /** Longest side in millimetres when it is grabbed. */
  size: number
): (grab: Pick<Grab, 'shift' | 'turn' | 'factor'>, stage: Stage, options: Options) => Transform {
  // A copy, because the original changes with every step the object makes.
  const from = world.clone()
  const start = new Vector3().setFromMatrixPosition(from)
  const largest = Math.max(1, LARGEST_SIZE / size)
  const fromWorld = parentWorld.clone().invert()
  const last = { position: start.clone(), turn: 0, factor: 1 }

  function moved({ x, y }: Grab['shift'], { camera, width, height }: Stage, path: HandPath): Vector3 | null {
    const onScreen = start.clone().project(camera)
    const dx = (x / width) * 2
    const dy = (-y / height) * 2

    if (path === 'x' || path === 'y' || path === 'z') {
      const axis = AXES[path]
      const pixels = (to: Vector3): Vector2 => {
        const spot = start.clone().add(to).project(camera).sub(onScreen)
        return new Vector2((spot.x * width) / 2, (-spot.y * height) / 2)
      }
      const along = pixels(axis)
      // How far a millimetre across the screen goes, to compare the axis with.
      const across = pixels(new Vector3().setFromMatrixColumn(camera.matrixWorld, 0)).length()
      const speed = Math.max(along.length(), across / MOST_SPEEDUP)
      const distance = along.normalize().dot(new Vector2(x, y)) / Math.max(speed, 1e-6)
      return start.clone().addScaledVector(axis, distance)
    }

    const away = camera.getWorldDirection(new Vector3())
    // Along X or along Z, whichever the viewer faces more, so the object stays on the grid's lines.
    const facing = Math.abs(away.x) > Math.abs(away.z) ? AXES.x : AXES.z
    const plane = new Plane().setFromNormalAndCoplanarPoint(path === 'floor' ? AXES.y : facing, start)
    const raycaster = new Raycaster()
    raycaster.setFromCamera(new Vector2(onScreen.x + dx, onScreen.y + dy), camera)
    return raycaster.ray.intersectPlane(plane, new Vector3())
  }

  return ({ shift, turn, factor }, stage, { path, snapping: { step, relative }, mirrored }) => {
    const goal = moved(shift, stage, path)
    // Above the horizon there is no floor. The object waits where it was.
    if (goal) {
      for (const axis of ['x', 'y', 'z'] as const) {
        const origin = start[axis]
        const value = Math.min(Math.max(REACH, origin), Math.max(Math.min(-REACH, origin), goal[axis]))
        last.position[axis] =
          step === null ? value : settle(value, step, relative ? origin : 0, last.position[axis])
      }
    }

    if (kind === 'solid') {
      // In a mirrored picture, a hand is seen turning the other way.
      const angle = mirrored ? -turn : turn
      last.turn = step === null ? angle : settle(angle, 15, 0, last.turn)
      const size = Math.min(largest, Math.max(SMALLEST_FACTOR, factor))
      last.factor = step === null ? size : Math.max(0.25, settle(size, 0.25, 0, last.factor))
    }

    const axis = path === 'x' || path === 'z' ? AXES[path] : AXES.y
    const change = new Matrix4()
      .compose(
        last.position,
        new Quaternion().setFromAxisAngle(axis, (last.turn * Math.PI) / 180),
        new Vector3().setScalar(last.factor)
      )
      .multiply(new Matrix4().makeTranslation(start.clone().negate()))
    return transformOf(fromWorld.clone().multiply(change).multiply(from))
  }
}
