import { useEffect, useMemo } from 'react'
import type { ThreeElements } from '@react-three/fiber'
import type { SceneObject } from '@shared/scene'
import { dress } from '@/lib/models/materials'
import { acceleratedRaycast } from '@/lib/models/place'
import { useAssets } from '@/stores/assets'
import { importedBody } from './body'
import { MISSING_COLOR } from './objects'
import { Glow, type GlowKind } from './Glow'

interface Props {
  object: SceneObject
  shadows: boolean
  outline: GlowKind | undefined
  handlers: Partial<ThreeElements['mesh']>
}

/** A body from an imported model, with the file's own material and the user's changes on top. */
export function ImportedMesh({ object, shadows, outline, handlers }: Props): React.JSX.Element | null {
  const { source, color, opacity, roughness, metalness, wireframe } = object
  const asset = source?.asset ?? ''
  const status = useAssets((state) => state.opened[asset]?.status)
  useEffect(() => void useAssets.getState().ensure(asset), [asset])

  const body = status === 'ready' ? importedBody(object) : null
  const original = body?.material
  const material = useMemo(
    () => original && dress(original, { color, opacity, roughness, metalness, wireframe }),
    [original, color, opacity, roughness, metalness, wireframe]
  )
  useEffect(() => () => material?.dispose(), [material])

  if (status === 'failed' || (status === 'ready' && !body)) {
    // Something to click on, so a model that can't be opened can still be found and removed.
    return (
      <mesh {...handlers}>
        <boxGeometry args={[20, 20, 20]} />
        <meshBasicMaterial color={MISSING_COLOR} wireframe />
      </mesh>
    )
  }
  if (!body || !material) return null
  return (
    <>
      <mesh
        geometry={body.geometry}
        material={material}
        raycast={acceleratedRaycast}
        castShadow={shadows && opacity >= 0.5 && !wireframe}
        receiveShadow={shadows && !wireframe}
        {...handlers}
      />
      {outline && <Glow geometry={body.geometry} kind={outline} />}
    </>
  )
}
