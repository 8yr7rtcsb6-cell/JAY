import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  ArrowHelper,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  EdgesGeometry,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Vector3
} from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import type { SceneObject } from '@shared/scene'
import { isCalm, token } from '@/lib/look'
import { geometryOf } from '@/features/stage/body'
import { isSolid } from '@/features/stage/objects'
import { withContents, worldMatrix } from '@/features/stage/tree'
import { rootOf } from '@/lib/physics/plan'
import { newPose, poseAt, type Recording } from '@/lib/physics/recording'
import { FRAME_RATE, VALUES, type Plan, type PlanShape } from '@/lib/physics/types'
import { usePhysics } from '@/stores/physics'
import { useStudio } from '@/stores/studio'
import { startOf } from './Playback'

/** WebGL can't read the theme, so these repeat its cyan and ink. */
const ONE = new Vector3(1, 1, 1)
/** Without a selection, this many objects show their way. More would only be a tangle. */
const MOST = 24
const GHOSTS = 7
/** An arrow is as long as the way in this many seconds. */
const ARROW_SECONDS = 0.08
const FLASH_SECONDS = 0.35
const FLASHES = 10

/** Never catches a click that is meant for an object. */
const quiet = <T extends { raycast: unknown }>(thing: T): T => Object.assign(thing, { raycast: () => null })

/** The bodies that are shown in more detail: the selected ones, or else all that move. */
function useWatched(plan: Plan | undefined): number[] {
  const objects = useStudio((state) => state.objects)
  const selectedIds = useStudio((state) => state.selectedIds)
  const loose = useStudio((state) => state.physics.loose)
  return useMemo(() => {
    if (!plan) return []
    const moves = plan.bodies.flatMap(({ motion }, index) => (motion === 'still' && !plan.events.some(({ what }) => what === plan.bodies[index]?.id) ? [] : [index]))
    const roots = new Set(selectedIds.map((id) => rootOf(objects, loose, id)))
    const picked = moves.filter((index) => roots.has(plan.bodies[index]?.id ?? ''))
    return (picked.length > 0 ? picked : moves).slice(0, MOST)
  }, [plan, objects, selectedIds, loose])
}

/** Adds what `make` returns to the scene for as long as the component is there. */
function useDrawn<T extends Group>(make: () => T, deps: unknown[]): T {
  const { scene, invalidate } = useThree()
  const drawn = useMemo(make, deps)
  useEffect(() => {
    scene.add(drawn)
    invalidate()
    return () => {
      scene.remove(drawn)
      drawn.traverse((node) => {
        if (node instanceof Mesh || node instanceof Line) {
          if (!node.userData['shared']) node.geometry.dispose()
          for (const material of [node.material].flat()) material.dispose()
        }
      })
      invalidate()
    }
  }, [scene, drawn, invalidate])
  return drawn
}

const current = (plan: Plan): Recording | null => {
  const { recording } = usePhysics.getState()
  return recording?.plan === plan ? recording : null
}

function Paths({ plan }: { plan: Plan }): null {
  const watched = useWatched(plan)
  const frames = Math.round(plan.seconds * FRAME_RATE) + 1
  const group = useDrawn(() => {
    const made = new Group()
    for (const index of watched) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(frames * 3), 3))
      geometry.setDrawRange(0, 0)
      const line = quiet(new Line(geometry, new LineBasicMaterial({ color: token('cyan'), transparent: true, opacity: 0.55, depthWrite: false })))
      line.frustumCulled = false
      line.userData['body'] = index
      made.add(line)
    }
    return made
  }, [plan, watched, frames])
  const filled = useRef({ group, count: 0 })

  useFrame(() => {
    const recording = current(plan)
    if (!recording) return
    if (filled.current.group !== group) filled.current = { group, count: 0 }
    const { count: from } = filled.current
    if (from === recording.count) return
    for (const line of group.children) {
      if (!(line instanceof Line)) continue
      const points = line.geometry.getAttribute('position')
      const body = Number(line.userData['body'])
      for (let frame = from; frame < recording.count; frame++) {
        const at = (frame * plan.bodies.length + body) * VALUES
        points.setXYZ(frame, recording.frames[at] ?? 0, recording.frames[at + 1] ?? 0, recording.frames[at + 2] ?? 0)
      }
      points.needsUpdate = true
      line.geometry.setDrawRange(0, recording.count)
    }
    filled.current.count = recording.count
  })
  return null
}

/** Faint copies along the way, so the whole motion can be seen in one picture. */
function Ghosts({ plan, objects }: { plan: Plan; objects: SceneObject[] }): null {
  const watched = useWatched(plan)
  const group = useDrawn(() => {
    const made = new Group()
    for (const index of watched) {
      const body = plan.bodies[index]
      if (!body) continue
      const back = startOf(body).invert()
      const members = withContents(objects, [body.id]).filter(({ kind }) => isSolid(kind))
      for (let step = 1; step <= GHOSTS; step++) {
        const ghost = new Group()
        ghost.matrixAutoUpdate = false
        ghost.userData = { body: index, part: step / GHOSTS }
        ghost.visible = false
        for (const member of members) {
          const geometry = geometryOf(member)
          if (!geometry) continue
          const mesh = quiet(new Mesh(geometry, new MeshBasicMaterial({ color: member.color, transparent: true, opacity: 0.05 + 0.13 * (step / GHOSTS), depthWrite: false })))
          mesh.userData['shared'] = true
          mesh.matrixAutoUpdate = false
          mesh.matrix.copy(back).multiply(worldMatrix(objects, member.id))
          ghost.add(mesh)
        }
        made.add(ghost)
      }
    }
    return made
  }, [plan, watched, objects])
  const pose = useMemo(newPose, [])

  useFrame(() => {
    const recording = current(plan)
    if (!recording) return
    const last = Math.round(plan.seconds * FRAME_RATE)
    for (const ghost of group.children) {
      const time = (Number(ghost.userData['part']) * last) / FRAME_RATE
      ghost.visible = time * FRAME_RATE <= recording.count - 1
      if (!ghost.visible) continue
      poseAt(recording, Number(ghost.userData['body']), time, pose)
      ghost.matrix.compose(pose.position, pose.turn, ONE)
      ghost.matrixWorldNeedsUpdate = true
    }
  })
  return null
}

function Arrows({ plan }: { plan: Plan }): null {
  const watched = useWatched(plan)
  const group = useDrawn(() => {
    const made = new Group()
    for (const index of watched) {
      const arrow = new ArrowHelper(new Vector3(1, 0, 0), new Vector3(), 1, token('cyan'))
      arrow.traverse(quiet)
      arrow.userData['body'] = index
      made.add(arrow)
    }
    return made
  }, [plan, watched])
  const pose = useMemo(newPose, [])

  useFrame(() => {
    const recording = current(plan)
    const { time } = usePhysics.getState()
    for (const arrow of group.children) {
      if (!(arrow instanceof ArrowHelper)) continue
      const body = Number(arrow.userData['body'])
      const at = (Math.min(Math.max(0, (recording?.count ?? 0) - 1), Math.round(time * FRAME_RATE)) * plan.bodies.length + body) * VALUES
      const speed = new Vector3(recording?.frames[at + 7] ?? 0, recording?.frames[at + 8] ?? 0, recording?.frames[at + 9] ?? 0)
      const length = speed.length() * ARROW_SECONDS
      arrow.visible = recording !== null && length > 1
      if (!recording || !arrow.visible) continue
      arrow.position.copy(poseAt(recording, body, time, pose).position)
      arrow.setDirection(speed.normalize())
      arrow.setLength(length, Math.min(8, length * 0.4), Math.min(4, length * 0.2))
    }
  })
  return null
}

function outlineOf(shape: PlanShape): BufferGeometry {
  const lines = (solid: BufferGeometry): BufferGeometry => {
    const edges = new EdgesGeometry(solid, 8)
    solid.dispose()
    return edges
  }
  switch (shape.type) {
    case 'box':
      return lines(new BoxGeometry(...shape.half.map((side) => side * 2)))
    case 'ball':
      return lines(new SphereGeometry(shape.radius, 16, 10))
    case 'cylinder':
      return lines(new CylinderGeometry(shape.radius, shape.radius, shape.half * 2, 24))
    case 'cone':
      return lines(new ConeGeometry(shape.radius, shape.half * 2, 24))
    case 'capsule':
      return lines(new CapsuleGeometry(shape.radius, shape.half * 2, 6, 16))
    case 'hull':
      return lines(new ConvexGeometry(Array.from({ length: shape.points.length / 3 }, (_, index) => new Vector3().fromArray(shape.points, index * 3))))
    case 'mesh': {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(shape.points, 3))
      geometry.setIndex(new BufferAttribute(shape.corners, 1))
      return lines(geometry)
    }
  }
}

/** What the calculation really uses for collisions, which can be simpler than what is drawn. */
function Shapes({ plan }: { plan: Plan }): null {
  const group = useDrawn(() => {
    const made = new Group()
    plan.bodies.forEach((body, index) => {
      const outline = new Group()
      outline.matrixAutoUpdate = false
      outline.userData['body'] = index
      for (const { shape, position, turn } of body.parts) {
        const line = quiet(new LineSegments(outlineOf(shape), new LineBasicMaterial({ color: token('ink'), transparent: true, opacity: 0.7, depthTest: false })))
        line.position.set(...position)
        line.quaternion.set(...turn)
        outline.add(line)
      }
      made.add(outline)
    })
    return made
  }, [plan])
  const pose = useMemo(newPose, [])
  useFrame(() => {
    const recording = current(plan)
    for (const outline of group.children) {
      const index = Number(outline.userData['body'])
      const body = plan.bodies[index]
      if (recording && recording.count > 0) poseAt(recording, index, usePhysics.getState().time, pose)
      else if (body) pose.position.set(...body.position) && pose.turn.set(...body.turn)
      outline.matrix.compose(pose.position, pose.turn, ONE)
      outline.matrixWorldNeedsUpdate = true
    }
  })
  return null
}

/** A ring where two things just hit each other. Faster hits make a bigger one. */
function Flashes({ plan }: { plan: Plan }): null {
  const { camera } = useThree()
  const group = useDrawn(() => {
    const made = new Group()
    for (let index = 0; index < FLASHES; index++) {
      const ring = quiet(new Mesh(new RingGeometry(0.82, 1, 40), new MeshBasicMaterial({ color: token('ink'), transparent: true, depthTest: false })))
      ring.visible = false
      ring.renderOrder = 90
      made.add(ring)
    }
    return made
  }, [plan])
  const calm = useMemo(isCalm, [])
  useFrame(() => {
    const recording = current(plan)
    const { time } = usePhysics.getState()
    const now = time > 0 && recording ? recording.impacts.filter(({ at }) => at <= time && time - at < FLASH_SECONDS).slice(-FLASHES) : []
    group.children.forEach((ring, index) => {
      const impact = now[index]
      ring.visible = impact !== undefined
      if (!impact || !(ring instanceof Mesh)) return
      const age = (time - impact.at) / FLASH_SECONDS
      ring.position.set(...impact.point)
      ring.quaternion.copy(camera.quaternion)
      ring.scale.setScalar(plan.unit * Math.min(1.2, 0.2 + impact.speed / 4000) * (calm ? 1 : 0.4 + 0.6 * Math.sqrt(age)))
      ring.material.opacity = 1 - age
    })
  })
  return null
}

const COILS = 9
/** Zigzag from (0,0,0) to (1,0,0), with straight ends. */
const SPRING_LINE = [0, 0, 0, 0.1, 0, 0, ...Array.from({ length: COILS * 2 }, (_, index) => [0.1 + (0.8 * (index + 0.5)) / (COILS * 2), index % 2 ? -1 : 1, 0]).flat(), 0.9, 0, 0, 1, 0, 0]

function lineOf(points: number[], color: string): Line {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
  const line = quiet(new Line(geometry, new LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false })))
  line.renderOrder = 80
  line.frustumCulled = false
  return line
}

const circle = (radius: number): number[] =>
  Array.from({ length: 33 }, (_, index) => [0, Math.cos((index / 16) * Math.PI) * radius, Math.sin((index / 16) * Math.PI) * radius]).flat()

/** Shows where things are linked. The chosen link is cyan. */
function LinkMarks({ plan }: { plan: Plan }): null {
  const linkId = usePhysics((state) => state.linkId)
  const size = plan.unit * 0.3
  const group = useDrawn(() => {
    const made = new Group()
    const startAt = (index: number): Matrix4 => {
      const body = plan.bodies[index]
      return body ? startOf(body).invert() : new Matrix4()
    }
    for (const link of plan.links) {
      const color = link.id === linkId ? token('cyan') : token('ink')
      const mark = new Group()
      const along = new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), new Vector3(...link.axis).normalize())
      if (link.kind === 'spring') mark.add(lineOf(SPRING_LINE, color))
      if (link.kind === 'hinge') mark.add(lineOf([-size * 1.6, 0, 0, size * 1.6, 0, 0], color), lineOf(circle(size), color))
      if (link.kind === 'slider') mark.add(lineOf([-size * 3, 0, 0, size * 3, 0, 0], color), lineOf([size * 2.4, size * 0.4, 0, size * 3, 0, 0, size * 2.4, -size * 0.4, 0], color), lineOf([-size * 2.4, size * 0.4, 0, -size * 3, 0, 0, -size * 2.4, -size * 0.4, 0], color))
      if (link.kind === 'ball' || link.kind === 'fixed') {
        for (const turn of [new Quaternion(), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)]) {
          const line = lineOf(link.kind === 'ball' ? circle(size * 0.7) : [-size * 0.7, 0, 0, size * 0.7, 0, 0], color)
          line.quaternion.copy(turn)
          mark.add(line)
        }
      }
      mark.userData = {
        link,
        onB: new Vector3(...link.at).applyMatrix4(startAt(link.b)),
        onA: new Vector3(...link.from).applyMatrix4(startAt(link.a)),
        along: new Quaternion().setFromRotationMatrix(startAt(link.b)).multiply(along)
      }
      made.add(mark)
    }
    return made
  }, [plan, linkId, size])
  const [poseA, poseB] = useMemo(() => [newPose(), newPose()], [])

  useFrame(() => {
    const recording = current(plan)
    const { time } = usePhysics.getState()
    for (const mark of group.children) {
      const { link, onA, onB, along } = mark.userData as { link: Plan['links'][number]; onA: Vector3; onB: Vector3; along: Quaternion }
      const place = (index: number, pose: typeof poseA): void => {
        const body = plan.bodies[index]
        if (body && recording && recording.count > 0) poseAt(recording, index, time, pose)
        else if (body) {
          pose.position.set(...body.position)
          pose.turn.set(...body.turn)
        } else {
          pose.position.set(0, 0, 0)
          pose.turn.identity()
        }
      }
      place(link.b, poseB)
      const end = onB.clone().applyQuaternion(poseB.turn).add(poseB.position)
      const letGo = plan.events.some((event) => event.do === 'release' && event.what === link.id && event.at <= time && time > 0)
      mark.visible = !letGo
      if (link.kind === 'spring') {
        place(link.a, poseA)
        const from = onA.clone().applyQuaternion(poseA.turn).add(poseA.position)
        const way = end.sub(from)
        mark.position.copy(from)
        mark.scale.set(Math.max(0.01, way.length()), size * 0.5, 1)
        mark.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), way.normalize())
      } else {
        mark.position.copy(end)
        mark.quaternion.copy(poseB.turn).multiply(along)
      }
    }
  })
  return null
}

/** Everything that is drawn on top of the objects to make the motion easier to understand. */
export function Overlays(): React.JSX.Element | null {
  const plan = usePhysics((state) => state.recording?.plan)
  const shown = usePhysics((state) => state.shown)
  const objects = useStudio((state) => state.objects)
  if (!plan) return null
  return (
    <>
      <LinkMarks plan={plan} />
      <Flashes plan={plan} />
      {shown.paths && <Paths plan={plan} />}
      {shown.ghosts && <Ghosts plan={plan} objects={objects} />}
      {shown.arrows && <Arrows plan={plan} />}
      {shown.shapes && <Shapes plan={plan} />}
    </>
  )
}
