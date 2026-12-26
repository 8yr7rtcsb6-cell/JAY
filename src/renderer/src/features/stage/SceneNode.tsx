import type { ThreeEvent } from '@react-three/fiber'
import { useQuality } from '@/lib/look'
import { useStudio } from '@/stores/studio'
import type { SceneObject } from '@shared/scene'
import { Glow, type GlowKind } from './Glow'
import { ImportedMesh } from './ImportedMesh'
import { BULB, edgesFor, geometryFor, isShape } from './objects'
import { childrenOf, clickTarget } from './tree'

/** A click that travelled further than this turned the view. */
const CLICK_DISTANCE = 4
/** Light falls off with the square of the distance, and distances are in millimetres. */
const LAMP_POWER = 12000

/** The lines belong to the shape. They shouldn't catch clicks themselves. */
const ignoreClicks = (): null => null

function onClick(event: ThreeEvent<MouseEvent>, id: string, targetOf?: (id: string) => string): void {
  event.stopPropagation()
  if (event.delta > CLICK_DISTANCE) return
  const { objects, select, toggle } = useStudio.getState()
  const target = targetOf?.(id) ?? clickTarget(objects, id)
  if (event.shiftKey || event.ctrlKey || event.metaKey) toggle(target)
  else select(target)
}

interface Props {
  object: SceneObject
  objects: SceneObject[]
  shadows: boolean
  /** Ids of the lamps that cast shadows. */
  casting: string[]
  selectable: boolean
  /** Objects with an outline. It covers everything inside them too. */
  glowing: Partial<Record<string, GlowKind>>
  glow?: GlowKind
  /** What a click on an object selects. Usually everything it is attached to. */
  targetOf?: (id: string) => string
}

/** One object with everything attached to it. */
export function SceneNode({ object, objects, shadows, casting, selectable, glowing, glow, targetOf }: Props): React.JSX.Element {
  const { lamp } = useQuality()
  const { id, kind, color, opacity, roughness, metalness, wireframe, brightness } = object
  const handlers = selectable && {
    onClick: (event: ThreeEvent<MouseEvent>) => onClick(event, id, targetOf),
    // Reaches into a group.
    onDoubleClick: (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation()
      useStudio.getState().select(id)
    }
  }
  const seeThrough = opacity < 1
  const outline = glow ?? glowing[id]

  return (
    <group name={id} position={object.position} rotation={object.rotation} scale={object.scale}>
      {isShape(kind) && (
        <>
          <mesh
            geometry={geometryFor(kind)}
            // Glass would look wrong with the shadow of a solid body.
            castShadow={shadows && opacity >= 0.5 && !wireframe}
            receiveShadow={shadows && !wireframe}
            {...handlers}
          >
            <meshStandardMaterial
              // Three.js builds a different program for these, so the material starts afresh.
              key={`${seeThrough} ${wireframe}`}
              color={color}
              roughness={roughness}
              metalness={metalness}
              wireframe={wireframe}
              transparent={seeThrough}
              opacity={opacity}
              depthWrite={!seeThrough}
            />
          </mesh>
          {!wireframe && (
            <lineSegments geometry={edgesFor(kind)} raycast={ignoreClicks}>
              <lineBasicMaterial color="white" transparent opacity={0.16} />
            </lineSegments>
          )}
        </>
      )}
      {kind === 'mesh' && (
        <ImportedMesh object={object} shadows={shadows} outline={outline} handlers={handlers || {}} />
      )}
      {kind === 'lamp' && (
        <>
          <mesh geometry={BULB} {...handlers}>
            <meshBasicMaterial color={color} />
          </mesh>
          <pointLight
            color={color}
            intensity={brightness * LAMP_POWER}
            castShadow={shadows && casting.includes(id)}
            shadow-mapSize={[lamp, lamp]}
            shadow-camera-near={4}
            shadow-camera-far={900}
            shadow-normalBias={0.6}
          />
        </>
      )}
      {outline && isShape(kind) && <Glow geometry={geometryFor(kind)} kind={outline} />}
      {outline && kind === 'lamp' && <Glow geometry={BULB} kind={outline} />}
      {childrenOf(objects, id).map((child) => (
        <SceneNode
          key={child.id}
          object={child}
          objects={objects}
          shadows={shadows}
          casting={casting}
          selectable={selectable}
          glowing={glowing}
          glow={outline}
          targetOf={targetOf}
        />
      ))}
    </group>
  )
}
