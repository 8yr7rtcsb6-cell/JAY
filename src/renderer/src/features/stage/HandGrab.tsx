import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Box3, Euler, Matrix4, Object3D, Quaternion, Raycaster, Vector2, Vector3 } from 'three'
import type { Transform } from '@shared/scene'
import { isCalm } from '@/lib/look'
import { placeOn } from '@/features/hands/drawHands'
import { cursorsOf, type Spot } from '@/lib/hands/cursor'
import { createGrabber } from '@/lib/hands/grab'
import { useGrab } from '@/stores/grab'
import { useHands } from '@/stores/hands'
import { useStudio } from '@/stores/studio'
import { useSystem } from '@/stores/system'
import { AXIS_COLORS } from './objects'
import { createPlacer } from './placement'
import { clickTarget } from './tree'
import { CONTENT } from './ViewControls'

/** Fingertips cover what they point at, so nearby counts too. Pixels. */
const NEARBY = 22
const RING = Array.from({ length: 8 }, (_, index): Spot => {
  const angle = (index / 8) * Math.PI * 2
  return { x: Math.cos(angle) * NEARBY, y: Math.sin(angle) * NEARBY }
})
/** The camera sends 10 to 30 pictures a second. The object glides between them. */
const GLIDE_SECONDS = 0.06

interface Held {
  id: string
  node: Object3D
  place: ReturnType<typeof createPlacer>
  before: Transform
  goal: Transform
}

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>
  /** Whether the whole camera picture is shown, or it fills the stage. */
  whole: boolean
}

function apply(node: Object3D, { position, rotation, scale }: Transform): void {
  node.position.set(...position)
  node.rotation.set(...rotation)
  node.scale.set(...scale)
}

/**
 * Lets hands grab, move, turn and resize objects. Like the gizmo it changes only the drawing until
 * the object is let go, so one grab is one step to undo.
 */
export function HandGrab({ videoRef, whole }: Props): React.JSX.Element | null {
  const { camera, scene, size, invalidate, gl } = useThree()
  const heldRef = useRef<Held | null>(null)
  const instant = useMemo(isCalm, [])

  useEffect(() => {
    const grabber = createGrabber()
    const raycaster = new Raycaster()
    let mouseDown = false

    const hit = ({ x, y }: Spot): string | null => {
      const content = scene.getObjectByName(CONTENT)
      if (!content) return null
      raycaster.setFromCamera(new Vector2((x / size.width) * 2 - 1, 1 - (y / size.height) * 2), camera)
      let node = raycaster.intersectObject(content, true)[0]?.object ?? null
      while (node && !node.name) node = node.parent
      const { objects } = useStudio.getState()
      return node && objects.some(({ id }) => id === node.name) ? clickTarget(objects, node.name) : null
    }
    const pick = (spot: Spot): string | null => {
      let id = hit(spot)
      for (const { x, y } of RING) id ??= hit({ x: spot.x + x, y: spot.y + y })
      return id
    }

    const release = (keep: boolean): void => {
      const held = heldRef.current
      heldRef.current = null
      grabber.drop()
      useGrab.setState({ held: null, hover: null })
      if (!held) return
      apply(held.node, keep ? held.goal : held.before)
      invalidate()
      if (keep && JSON.stringify(held.goal) !== JSON.stringify(held.before)) {
        useStudio.getState().move([{ id: held.id, ...held.goal }])
      }
    }

    const take = (id: string): Held | null => {
      const node = scene.getObjectByName(id)
      const object = useStudio.getState().objects.find((entry) => entry.id === id)
      if (!node || !object) return null
      node.updateWorldMatrix(true, false)
      const { position, rotation, scale } = object
      const before = { position, rotation, scale }
      const parent = node.parent?.matrixWorld ?? new Matrix4()
      const longest = Math.max(1, ...new Box3().setFromObject(node).getSize(new Vector3()).toArray())
      const place = createPlacer(node.matrixWorld, parent, object.kind === 'lamp' ? 'lamp' : 'solid', longest)
      useStudio.getState().select(id)
      return { id, node, place, before, goal: before }
    }

    const onHands = (at: number): void => {
      const video = videoRef.current
      const { hands, reading, status } = useHands.getState()
      if (!video?.videoWidth || status !== 'tracking') return
      const mirrored = useSystem.getState().settings.cameraMirrored
      const place = placeOn({
        width: size.width,
        height: size.height,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        whole,
        mirrored
      })
      const { gestures } = useSystem.getState().settings.hands
      const seen = cursorsOf(hands, reading.hands, place).filter(({ side }) => gestures.use === 'both' || gestures.use === side)
      if (mouseDown) return useGrab.setState({ cursors: seen, hover: null })

      const { objects, selectedIds, snap, gridStep } = useStudio.getState()
      const { hover, grab: done, holding } = grabber.step(seen, at, {
        pick,
        selected: selectedIds.length === 1 ? (selectedIds[0] ?? null) : null
      })
      // What the user switched off simply doesn't happen. The rest of the gesture goes on.
      const grab = done && {
        ...done,
        turn: gestures.turn ? done.turn * gestures.turnSpeed : 0,
        ...(gestures.resize ? {} : { factor: 1, doing: 'move' as const })
      }
      // A turned hand may not look like a pinch any more, but it still holds.
      const cursors = seen.map((cursor) =>
        holding.includes(cursor.side) ? { ...cursor, pose: 'pinch' as const } : cursor
      )
      if (!grab) {
        if (heldRef.current) release(true)
        return useGrab.setState({ cursors, hover: gestures.highlight ? hover : null })
      }

      heldRef.current ??= take(grab.id)
      const held = heldRef.current
      if (!held) return release(false)
      const relative = objects.some(({ id, kind }) => id === held.id && kind === 'group')
      held.goal = held.place(
        grab,
        { camera, width: size.width, height: size.height },
        { path: useGrab.getState().path, snapping: { step: snap ? gridStep : null, relative }, mirrored }
      )
      const { held: shown } = useGrab.getState()
      const same = shown?.id === held.id && shown.doing === grab.doing
      useGrab.setState({ cursors, hover: null, held: same ? shown : { id: held.id, doing: grab.doing } })
      invalidate()
    }

    const stopHands = useHands.subscribe((state, before) => {
      if (state.hands !== before.hands) onHands(state.at)
      if (!state.status && before.status) {
        release(true)
        useGrab.setState({ cursors: [] })
      }
    })
    // Undo, delete or Esc while an object is held: the scene wins, and the hand lets go.
    const stopStudio = useStudio.subscribe(({ objects, selectedIds }, before) => {
      const held = heldRef.current
      if (held && (objects !== before.objects || !selectedIds.includes(held.id))) release(false)
    })
    // The mouse always goes first.
    const onDown = (): void => {
      release(true)
      mouseDown = true
    }
    const onUp = (): void => {
      mouseDown = false
    }
    gl.domElement.addEventListener('pointerdown', onDown, { capture: true })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      stopHands()
      stopStudio()
      gl.domElement.removeEventListener('pointerdown', onDown, { capture: true })
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      release(true)
      useGrab.setState({ cursors: [] })
    }
  }, [camera, scene, size, invalidate, gl, videoRef, whole])

  useFrame((_, seconds) => {
    const held = heldRef.current
    if (!held) return
    const { node, goal } = held
    // After a pause the clock counts the whole pause as one step.
    const share = instant ? 1 : 1 - Math.exp(-Math.min(seconds, 0.1) / GLIDE_SECONDS)
    const position = new Vector3(...goal.position)
    const turn = new Quaternion().setFromEuler(new Euler(...goal.rotation))
    const scale = new Vector3(...goal.scale)
    node.position.lerp(position, share)
    node.quaternion.slerp(turn, share)
    node.scale.lerp(scale, share)
    const left = node.position.distanceTo(position) + node.quaternion.angleTo(turn) * 20 + node.scale.distanceTo(scale) * 20
    if (left > 0.02) invalidate()
  })

  return <AxisLine heldRef={heldRef} />
}

/** Shows the line a locked object moves along and turns around. */
function AxisLine({ heldRef }: { heldRef: React.RefObject<Held | null> }): React.JSX.Element | null {
  const path = useGrab((state) => state.path)
  const held = useGrab((state) => state.held !== null)
  const lineRef = useRef<Object3D>(null)
  useFrame(() => {
    const node = heldRef.current?.node
    if (node && lineRef.current) node.getWorldPosition(lineRef.current.position)
  })
  if (!held || path === 'upright' || path === 'floor') return null
  return (
    <group ref={lineRef}>
      <mesh rotation={path === 'x' ? [0, 0, Math.PI / 2] : path === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, 0]}>
        <cylinderGeometry args={[0.35, 0.35, 600, 8]} />
        <meshBasicMaterial color={AXIS_COLORS[path]} transparent opacity={0.7} depthWrite={false} />
      </mesh>
    </group>
  )
}
