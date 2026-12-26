import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import {
  AlwaysStencilFunc,
  Color,
  DoubleSide,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  ShaderMaterial,
  Vector2,
  type BufferGeometry
} from 'three'
import { token } from '@/lib/look'
import { GLOW_COLORS } from './objects'
import { weld } from './weld'

/** Pixels around the object and how bright they are, from the inside out. */
const LAYERS = [
  { width: 2, strength: 1 },
  { width: 4, strength: 0.5 },
  { width: 6.5, strength: 0.28 },
  { width: 9.5, strength: 0.14 },
  { width: 13, strength: 0.06 }
]
/** After everything else in the scene. */
const FIRST = 100

const VERTEX = /* glsl */ `
uniform vec2 stage;
uniform float width;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  vec2 outwards = ( projectionMatrix * vec4( normalMatrix * normal, 0.0 ) ).xy * stage;
  gl_Position.xy += normalize( outwards + 1e-6 ) * width * 2.0 / stage * gl_Position.w;
}
`
const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float strength;
void main() {
  gl_FragColor = vec4( color, strength );
  #include <colorspace_fragment>
  #include <premultiplied_alpha_fragment>
}
`

const shells = new WeakMap<BufferGeometry, BufferGeometry>()

/** With one normal per side instead of one per corner, the outline would tear open at every edge. */
function shellOf(geometry: BufferGeometry): BufferGeometry {
  const known = shells.get(geometry)
  if (known) return known
  const shell = weld(geometry)
  shells.set(geometry, shell)
  return shell
}

const ignoreClicks = (): null => null

export type GlowKind = keyof typeof GLOW_COLORS

/**
 * A glowing outline, also through objects in front. The first pass marks where the object is
 * without drawing. Each wider layer then fills only what isn't marked yet, and marks it too.
 */
export function Glow({ geometry, kind }: { geometry: BufferGeometry; kind: GlowKind }): React.JSX.Element {
  const { width, height } = useThree((state) => state.size)
  const materials = useMemo(
    () =>
      [{ width: 0, strength: 0 }, ...LAYERS].map(
        (layer, index) =>
          new ShaderMaterial({
            uniforms: {
              stage: { value: new Vector2(1, 1) },
              width: { value: layer.width },
              strength: { value: layer.strength },
              color: { value: new Color(token(GLOW_COLORS[kind])) }
            },
            vertexShader: VERTEX,
            fragmentShader: FRAGMENT,
            transparent: true,
            side: DoubleSide,
            depthTest: false,
            depthWrite: false,
            colorWrite: index > 0,
            stencilWrite: true,
            stencilRef: 1,
            stencilFunc: index > 0 ? NotEqualStencilFunc : AlwaysStencilFunc,
            stencilZPass: ReplaceStencilOp
          })
      ),
    [kind]
  )
  useEffect(() => () => materials.forEach((material) => material.dispose()), [materials])
  for (const { uniforms } of materials) uniforms['stage']?.value.set(width, height)

  return (
    <>
      {materials.map((material, index) => (
        <mesh
          key={index}
          geometry={shellOf(geometry)}
          material={material}
          renderOrder={FIRST + index}
          raycast={ignoreClicks}
        />
      ))}
    </>
  )
}
