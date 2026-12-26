import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Matrix4, Vector3 } from 'three'
import type { SceneObject } from '@shared/scene'
import { worldMatrix } from '@/features/stage/tree'
import { newPose, poseAt } from '@/lib/physics/recording'
import type { PlanBody } from '@/lib/physics/types'
import { usePhysics } from '@/stores/physics'
import { useStudio } from '@/stores/studio'

const ONE = new Vector3(1, 1, 1)
/** After a pause, such as a hidden window, it goes on from where it was. */
const LONGEST_FRAME = 0.1

/** From where a body starts to a matrix that brings it into place, for anything drawn in the scene. */
export const startOf = ({ position, turn }: PlanBody): Matrix4 => {
  const pose = newPose()
  return new Matrix4().compose(pose.position.set(...position), pose.turn.set(...turn), ONE)
}

interface Moving {
  id: string
  index: number
  /** Before and after the change since the start. */
  left: Matrix4
  right: Matrix4
}

function movingOf(objects: SceneObject[], bodies: PlanBody[]): Moving[] {
  return bodies.map((body, index) => {
    const parentId = objects.find(({ id }) => id === body.id)?.parentId ?? null
    return {
      id: body.id,
      index,
      left: worldMatrix(objects, parentId).clone().invert(),
      right: startOf(body).invert().multiply(worldMatrix(objects, body.id))
    }
  })
}

/**
 * Shows the recorded run by placing the drawn objects, sixty times a second and without React.
 * Their own transforms stay as they are, so at time zero the set-up is back without a trace.
 */
export function Playback(): null {
  const { scene, invalidate } = useThree()
  const objects = useStudio((state) => state.objects)
  const plan = usePhysics((state) => state.recording?.plan)
  const moving = useMemo(() => movingOf(objects, plan?.bodies ?? []), [objects, plan])
  const pose = useMemo(newPose, [])

  useEffect(() => {
    invalidate()
    return usePhysics.subscribe(() => invalidate())
  }, [invalidate, moving])

  useFrame((_, delta) => {
    const { tick, playing } = usePhysics.getState()
    if (playing) tick(Math.min(delta, LONGEST_FRAME))
    const { time, recording } = usePhysics.getState()
    for (const { id, index, left, right } of moving) {
      const node = scene.getObjectByName(id)
      if (!node) continue
      if (time <= 0 || !recording || recording.count === 0 || recording.plan !== plan) {
        if (!node.matrixAutoUpdate) {
          node.matrixAutoUpdate = true
          node.updateMatrix()
          node.matrixWorldNeedsUpdate = true
        }
        continue
      }
      poseAt(recording, index, time, pose)
      node.matrixAutoUpdate = false
      node.matrix.compose(pose.position, pose.turn, ONE).premultiply(left).multiply(right)
      node.matrixWorldNeedsUpdate = true
    }
  })

  return null
}
