import { useMemo } from 'react'
import { ShadowMaterial } from 'three'
import type { Lighting } from '@shared/scene'

/** How strongly the lit room of `Ambient` reaches the floor, measured against the sun. */
const AMBIENT_POWER = 2

/**
 * Three.js makes the shadow of a weak lamp as dark as the sun's, however far away it is. This works
 * out how much of the light that should arrive at the floor is really blocked.
 */
const BLOCKED_LIGHT = /* glsl */ `
#include <shadowmask_pars_fragment>
uniform float ambientLight;
uniform float sunFacing;

float brightnessOf( vec3 light ) { return dot( light, vec3( 0.2126, 0.7152, 0.0722 ) ); }

float blockedLight() {
  float arriving = ambientLight;
  float blocked = 0.0;
  float amount;

  #ifdef USE_SHADOWMAP
  #if NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow sun;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
    sun = directionalLightShadows[ i ];
    amount = brightnessOf( directionalLights[ i ].color ) * sunFacing;
    arriving += amount;
    blocked += amount * ( 1.0 - getShadow( directionalShadowMap[ i ], sun.shadowMapSize, sun.shadowIntensity, sun.shadowBias, sun.shadowRadius, vDirectionalShadowCoord[ i ] ) );
  }
  #pragma unroll_loop_end
  #endif

  #if NUM_POINT_LIGHT_SHADOWS > 0
  PointLightShadow lamp;
  float away;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
    lamp = pointLightShadows[ i ];
    away = max( length( vPointShadowCoord[ i ].xyz ), 1.0 );
    amount = brightnessOf( pointLights[ i ].color ) * abs( vPointShadowCoord[ i ].y ) / ( away * away * away );
    arriving += amount;
    blocked += amount * ( 1.0 - getPointShadow( pointShadowMap[ i ], lamp.shadowMapSize, lamp.shadowIntensity, lamp.shadowBias, lamp.shadowRadius, vPointShadowCoord[ i ], lamp.shadowCameraNear, lamp.shadowCameraFar ) );
  }
  #pragma unroll_loop_end
  #endif
  #endif

  return blocked / max( arriving, 0.0001 );
}
`

/** A floor that shows nothing but shadows, so the camera stays visible through it. */
export function ShadowFloor({ light, size }: { light: Lighting; size: number }): React.JSX.Element {
  const uniforms = useMemo(() => ({ ambientLight: { value: 0 }, sunFacing: { value: 0 } }), [])
  uniforms.ambientLight.value = light.ambient * AMBIENT_POWER
  uniforms.sunFacing.value = Math.sin((light.height * Math.PI) / 180)

  const material = useMemo(() => {
    const floor = new ShadowMaterial({ transparent: true, opacity: 0.7, depthWrite: false })
    floor.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <shadowmask_pars_fragment>', BLOCKED_LIGHT)
        .replace('( 1.0 - getShadowMask() )', 'blockedLight()')
    }
    return floor
  }, [uniforms])

  return (
    <mesh rotation-x={-Math.PI / 2} position-y={-0.1} receiveShadow material={material}>
      <planeGeometry args={[size, size]} />
    </mesh>
  )
}
