import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Matrix4, Object3D, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { Transform, Vec3 } from '@shared/scene'
import { useGrab } from '@/stores/grab'
import { useStudio } from '@/stores/studio'
import { outermost, SMALLEST_SCALE, transformOf } from './tree'

const NO_MATRIX = new Matrix4()

/** Dragging a handle through the middle would turn the object inside out. */
function placeOf(node: Object3D): Transform {
  const { position, rotation, scale } = node
  return {
    position: position.toArray(),
    rotation: [rotation.x, rotation.y, rotation.z],
    scale: scale.toArray().map((value) => Math.max(SMALLEST_SCALE, Math.abs(value))) as Vec3
  }
}

function apply(node: Object3D, { position, rotation, scale }: Transform): void {
  node.position.set(...position)
  node.rotation.set(...rotation)
  node.scale.set(...scale)
}

/**
 * The handles that move, rotate and resize the selection. While dragging, only the drawing changes.
 * The store hears about it once, at the end, so a drag is one step to undo.
 */
export function Gizmo({ active }: { active: React.RefObject<boolean> }): null {
  const { camera, gl, scene, invalidate } = useThree()
  const { objects, selectedIds, tool, snap, gridStep } = useStudio()
  const inHand = useGrab((state) => state.held !== null)
  const controls = useMemo(() => new TransformControls(camera), [camera])
  /** Stands in for several objects at once. */
  const pivot = useMemo(() => new Object3D(), [])

  useEffect(() => {
    const helper = controls.getHelper()
    controls.setSize(0.8)
    controls.connect(gl.domElement)
    scene.add(pivot, helper)
    const redraw = (): void => invalidate()
    controls.addEventListener('change', redraw)
    return () => {
      controls.removeEventListener('change', redraw)
      controls.detach()
      scene.remove(pivot, helper)
      controls.dispose()
    }
  }, [controls, gl, pivot, scene, invalidate])

  useEffect(() => {
    controls.setRotationSnap(snap ? Math.PI / 12 : null)
    controls.setScaleSnap(snap ? 0.25 : null)
  }, [controls, snap])

  useEffect(() => {
    const ids = outermost(objects, selectedIds)
    const nodes = ids.map((id) => scene.getObjectByName(id)).filter((node) => node !== undefined)
    const [only] = nodes
    const onlyLamps = objects.every(({ id, kind }) => !ids.includes(id) || kind === 'lamp')
    if (inHand || tool === 'select' || !only || (tool === 'scale' && onlyLamps)) {
      controls.detach()
      invalidate()
      return
    }

    const several = nodes.length > 1
    if (several) {
      pivot.position.set(0, 0, 0)
      for (const node of nodes) pivot.position.add(node.getWorldPosition(new Vector3()))
      pivot.position.divideScalar(nodes.length)
      pivot.rotation.set(0, 0, 0)
      pivot.scale.set(1, 1, 1)
      pivot.updateMatrixWorld()
    }
    const handle = several ? pivot : only
    controls.setMode(tool)
    controls.attach(handle)

    // The middle of a group is rarely on the grid, but what is inside may be. So a single shape
    // snaps to the grid, and anything that holds several moves by whole steps.
    const inSteps = several || objects.some(({ id, kind }) => id === only.name && kind === 'group')
    controls.setTranslationSnap(snap && !inSteps ? gridStep : null)
    const start = handle.position.clone()

    const before = nodes.map((node) => ({
      node,
      place: placeOf(node),
      world: node.matrixWorld.clone(),
      fromWorld: (node.parent?.matrixWorld ?? NO_MATRIX).clone().invert()
    }))
    const undoPivot = pivot.matrixWorld.clone().invert()

    const follow = (): void => {
      if (snap && inSteps && tool === 'translate') {
        handle.position.sub(start).divideScalar(gridStep).round().multiplyScalar(gridStep).add(start)
      }
      if (!several) return
      // Resizing several objects keeps their proportions, or turned ones would be skewed.
      const [x, y, z] = pivot.scale.toArray().map(Math.abs)
      const factor = [x, y, z].reduce<number>(
        (most, value = 1) => (Math.abs(value - 1) > Math.abs(most - 1) ? value : most),
        1
      )
      const change = new Matrix4()
        .compose(pivot.position, pivot.quaternion, new Vector3().setScalar(Math.max(SMALLEST_SCALE, factor)))
        .multiply(undoPivot)
      for (const { node, world, fromWorld } of before) {
        apply(node, transformOf(fromWorld.clone().multiply(change).multiply(world)))
      }
    }
    const onDragging = ({ value }: { value: unknown }): void => {
      const orbit: unknown = scene.userData['orbit']
      if (orbit instanceof OrbitControls) orbit.enabled = !value
      if (value) return
      const places = before.map(({ node }) => ({ id: node.name, ...placeOf(node) }))
      const moved = before.some(({ place }, index) => {
        const now = places[index]
        return now && JSON.stringify({ ...now, id: '' }) !== JSON.stringify({ ...place, id: '' })
      })
      // React only touches what changed in the store, so correct the drawing here.
      for (const [index, { node }] of before.entries()) {
        const place = places[index]
        if (place) apply(node, place)
      }
      if (moved) useStudio.getState().move(places)
    }
    controls.addEventListener('objectChange', follow)
    controls.addEventListener('dragging-changed', onDragging)
    invalidate()
    return () => {
      controls.removeEventListener('objectChange', follow)
      controls.removeEventListener('dragging-changed', onDragging)
    }
  }, [controls, pivot, scene, objects, selectedIds, tool, snap, gridStep, inHand, invalidate])

  useFrame(() => {
    active.current = controls.dragging || controls.axis !== null
  })

  return null
}
