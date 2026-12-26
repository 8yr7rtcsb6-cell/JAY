import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Box3, PerspectiveCamera, Plane, Raycaster, Sphere, Vector2, Vector3, type Camera } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { isCalm } from '@/lib/look'
import { useStudio } from '@/stores/studio'
import { GRID_SIZE } from './Surroundings'

export const START_VIEW = { position: new Vector3(90, 85, 130), target: new Vector3(0, 10, 0) }

/** Holds all objects, and nothing else such as the grid. */
export const CONTENT = 'content'

// Remembered so leaving a section and coming back keeps the view.
const view = { position: START_VIEW.position.clone(), target: START_VIEW.target.clone() }

let current: Camera | null = null

/** What "right" and "away" mean to someone looking at the scene, each along the grid. */
export function viewAxes(): { right: Vector3; away: Vector3 } {
  const looking = current ? current.getWorldDirection(new Vector3()) : view.target.clone().sub(view.position)
  const alongX = Math.abs(looking.x) > Math.abs(looking.z)
  const away = alongX ? new Vector3(Math.sign(looking.x), 0, 0) : new Vector3(0, 0, Math.sign(looking.z) || -1)
  return { away, right: away.clone().cross(new Vector3(0, 1, 0)) }
}

let arriving: string[] = []

/** Zooms out once objects are drawn where they belong, but only when they don't fit into the view. */
export const reveal = (ids: string[]): void => void (arriving = ids)

/** The bars at the top and bottom cover this much of the view's half height. */
const FREE_HEIGHT = 0.8

/** Whether all of a box can be seen. */
function isInView(box: Box3, camera: Camera): boolean {
  const corner = new Vector3()
  return [0, 1, 2, 3, 4, 5, 6, 7].every((index) => {
    corner.set(index & 1 ? box.max.x : box.min.x, index & 2 ? box.max.y : box.min.y, index & 4 ? box.max.z : box.min.z)
    const { x, y, z } = corner.project(camera)
    return Math.abs(x) <= 1 && Math.abs(y) <= FREE_HEIGHT && z <= 1
  })
}

export interface ViewHandle {
  /** Point on the grid under a screen position, or null when it is above the horizon. */
  groundAt: (clientX: number, clientY: number) => [x: number, z: number] | null
  /** Moves the camera so the selection, or everything, fills the view. More `room` leaves space around it. */
  frame: (room?: number) => void
}

export function ViewControls({ ref }: { ref: React.Ref<ViewHandle> }): null {
  const { camera, gl, scene, size, invalidate, advance } = useThree()
  const orbit = useMemo(() => new OrbitControls(camera), [camera])

  useEffect(() => {
    current = camera
    camera.position.copy(view.position)
    orbit.target.copy(view.target)
    orbit.enableDamping = !isCalm()
    orbit.dampingFactor = 0.12
    orbit.minDistance = 25
    orbit.maxDistance = 1200
    orbit.connect(gl.domElement)
    const redraw = (): void => invalidate()
    orbit.addEventListener('change', redraw)
    // The gizmo looks here for something to pause while it is dragged.
    scene.userData['orbit'] = orbit
    invalidate()
    return () => {
      current = null
      view.position.copy(camera.position)
      view.target.copy(orbit.target)
      orbit.removeEventListener('change', redraw)
      orbit.dispose()
    }
  }, [camera, gl, orbit, scene, invalidate])

  /** Moves the camera so that a box fills the view, without turning it. */
  const frameBox = useCallback(
    (box: Box3, room = 1): void => {
      if (box.isEmpty() || !(camera instanceof PerspectiveCamera)) {
        camera.position.copy(START_VIEW.position)
        orbit.target.copy(START_VIEW.target)
      } else {
        const { center, radius } = box.getBoundingSphere(new Sphere())
        const narrow = Math.min(1, camera.aspect)
        const distance = (radius * 1.5 * room) / Math.sin((camera.fov * Math.PI) / 360) / narrow
        const direction = camera.position.clone().sub(orbit.target).normalize()
        orbit.target.copy(center)
        camera.position.copy(center).addScaledVector(direction, distance)
      }
      invalidate()
    },
    [camera, orbit, invalidate]
  )

  useFrame(() => {
    orbit.update()
    if (arriving.length === 0) return
    const content = scene.getObjectByName(CONTENT)
    if (!content) return
    const box = new Box3()
    for (const id of arriving) {
      const node = scene.getObjectByName(id)
      if (node) box.expandByObject(node)
    }
    if (box.isEmpty()) return
    arriving = []
    if (!isInView(box, camera)) frameBox(new Box3().setFromObject(content))
  })

  // Straight away: resizing clears the canvas, and waiting a frame would flicker.
  useLayoutEffect(() => advance(performance.now()), [size, advance])

  useImperativeHandle(ref, () => {
    const raycaster = new Raycaster()
    return {
      groundAt(clientX, clientY) {
        const box = gl.domElement.getBoundingClientRect()
        const x = ((clientX - box.left) / box.width) * 2 - 1
        const y = 1 - ((clientY - box.top) / box.height) * 2
        raycaster.setFromCamera(new Vector2(x, y), camera)
        const point = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0)), new Vector3())
        if (!point) return null
        const { snap, gridStep } = useStudio.getState()
        const half = GRID_SIZE / 2
        const place = (value: number): number => {
          const inside = Math.max(-half, Math.min(half, value))
          return snap ? Math.round(inside / gridStep) * gridStep : inside
        }
        return [place(point.x), place(point.z)]
      },

      frame(room) {
        const box = new Box3()
        for (const id of useStudio.getState().selectedIds) {
          const node = scene.getObjectByName(id)
          if (node) box.expandByObject(node)
        }
        const content = scene.getObjectByName(CONTENT)
        if (box.isEmpty() && content) box.expandByObject(content)
        frameBox(box, room)
      }
    }
  }, [camera, gl, scene, frameBox])

  return null
}
