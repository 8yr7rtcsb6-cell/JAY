import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { PMREMGenerator } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { Lighting } from '@shared/scene'
import { useQuality } from '@/lib/look'
import { gridColors } from './objects'
import { ShadowFloor } from './ShadowFloor'

export const GRID_SIZE = 300
const GRID_STEP = 10
const SUN_DISTANCE = 400
const SUN_POWER = 4
/** Half the width of the area with shadows. The grid's corners are 212 away. */
const SHADOW_REACH = 220

/** Light from all around. Metal and glass need something to reflect, so it is a small lit room. */
function Ambient({ strength }: { strength: number }): null {
  const { gl, scene, invalidate } = useThree()

  useEffect(() => {
    const generator = new PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = generator.fromScene(room, 0.04)
    scene.environment = target.texture
    invalidate()
    return () => {
      scene.environment = null
      target.dispose()
      room.dispose()
      generator.dispose()
    }
  }, [gl, scene, invalidate])

  useEffect(() => {
    scene.environmentIntensity = strength
    invalidate()
  }, [scene, strength, invalidate])

  return null
}

function Sun({ light }: { light: Lighting }): React.JSX.Element {
  const { sun: detail } = useQuality()
  const position = useMemo((): [number, number, number] => {
    const around = (light.direction * Math.PI) / 180
    const up = (light.height * Math.PI) / 180
    return [
      Math.sin(around) * Math.cos(up) * SUN_DISTANCE,
      Math.sin(up) * SUN_DISTANCE,
      Math.cos(around) * Math.cos(up) * SUN_DISTANCE
    ]
  }, [light.direction, light.height])

  return (
    <directionalLight
      position={position}
      color={light.sunColor}
      intensity={light.sun * SUN_POWER}
      castShadow={light.shadows}
      shadow-mapSize={[detail, detail]}
      shadow-normalBias={0.4}
    >
      <orthographicCamera
        attach="shadow-camera"
        args={[-SHADOW_REACH, SHADOW_REACH, SHADOW_REACH, -SHADOW_REACH, 1, SUN_DISTANCE * 2]}
      />
    </directionalLight>
  )
}

/** The grid, the light and the floor that catches shadows. */
export function Surroundings({ light }: { light: Lighting }): React.JSX.Element {
  // Read once: the theme changes in Settings, and this isn't on screen then.
  const colors = useMemo(gridColors, [])
  return (
    <>
      <Ambient strength={light.ambient} />
      <Sun light={light} />
      <gridHelper args={[GRID_SIZE, GRID_SIZE / GRID_STEP, ...colors]}>
        <lineBasicMaterial vertexColors transparent opacity={0.32} depthWrite={false} />
      </gridHelper>
      {light.shadows && <ShadowFloor light={light} size={GRID_SIZE * 2} />}
    </>
  )
}
