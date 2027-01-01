import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { NeutralToneMapping, PerspectiveCamera } from 'three'
import { Drawing } from '@/components/Drawing'
import { useDrawnLight, useQuality } from '@/lib/look'
import type { GlowKind } from '@/features/stage/Glow'
import { Gizmo } from '@/features/stage/Gizmo'
import { SceneNode } from '@/features/stage/SceneNode'
import { Surroundings } from '@/features/stage/Surroundings'
import { childrenOf } from '@/features/stage/tree'
import { CONTENT, START_VIEW, ViewControls, type ViewHandle } from '@/features/stage/ViewControls'
import { rootOf } from '@/lib/physics/plan'
import { hasWebGl, trustShaders } from '@/lib/webgl'
import { usePhysics } from '@/stores/physics'
import { useStudio } from '@/stores/studio'
import { Overlays } from './Overlays'
import { Playback } from './Playback'

const NO_LAMPS: string[] = []

/** The part that moves as one piece, and not the whole group once its parts are loose. */
const targetOf = (id: string): string => {
  const { objects, physics } = useStudio.getState()
  return rootOf(objects, physics.loose, id) ?? id
}

function Contents(): React.JSX.Element {
  const objects = useStudio((state) => state.objects)
  const light = useDrawnLight(useStudio((state) => state.light))
  const selectedIds = useStudio((state) => state.selectedIds)
  const glowing: Partial<Record<string, GlowKind>> = {}
  for (const id of selectedIds) glowing[id] = 'selected'
  return (
    <>
      <Surroundings light={light} />
      <group name={CONTENT}>
        {childrenOf(objects, null).map((object) => (
          <SceneNode key={object.id} object={object} objects={objects} shadows={light.shadows} casting={NO_LAMPS} selectable glowing={glowing} targetOf={targetOf} />
        ))}
      </group>
    </>
  )
}

/** Moves the picture aside, so its middle is in the middle of what the panel leaves free. */
function Aside({ covered }: { covered: number }): null {
  const { camera, size, invalidate } = useThree()
  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return
    camera.setViewOffset(size.width, size.height, covered / 2, 0, size.width, size.height)
    invalidate()
    return () => camera.clearViewOffset()
  }, [camera, size, covered, invalidate])
  return null
}

interface Props {
  ref: React.Ref<Pick<ViewHandle, 'frame'>>
  /** Pixels on the right that the panel is on top of. */
  covered: number
}

/** The same scene as in Studio, moving along its recorded run. */
export function PhysicsCanvas({ ref, covered }: Props): React.JSX.Element {
  const viewRef = useRef<ViewHandle>(null)
  const onGizmo = useRef(false)
  const pressedGizmo = useRef(false)
  const { pixels, smooth, sun } = useQuality()
  const [works] = useState(hasWebGl)
  const editable = usePhysics((state) => state.time === 0 && !state.playing)
  useEffect(() => {
    if (!editable) onGizmo.current = false
  }, [editable])
  const boxRef = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => ({
    frame: (room = 1) => {
      const { clientWidth = 1, clientHeight = 1 } = boxRef.current ?? {}
      const [whole, free] = [clientWidth, clientWidth - covered].map((width) => Math.min(1, Math.max(0.2, width / clientHeight)))
      viewRef.current?.frame((room * (whole ?? 1)) / (free ?? 1))
    }
  }), [covered])

  if (!works) {
    return (
      <p role="alert" className="absolute inset-0 grid place-items-center p-10 text-center text-amber">
        The physics sandbox needs WebGL, and this computer’s graphics driver doesn’t offer it.
      </p>
    )
  }
  return (
    <div
      ref={boxRef}
      role="application"
      aria-label="Physics sandbox"
      tabIndex={0}
      onPointerDownCapture={(event) => {
        event.currentTarget.focus()
        pressedGizmo.current = onGizmo.current
      }}
      onClickCapture={(event) => pressedGizmo.current && event.stopPropagation()}
      className="absolute inset-0 -outline-offset-2"
    >
      <Drawing>
        <Canvas
          frameloop="demand"
          shadows={sun > 0 && 'percentage'}
          dpr={[...pixels]}
          onCreated={({ gl }) => trustShaders(gl)}
          gl={{ alpha: true, stencil: true, antialias: smooth, toneMapping: NeutralToneMapping }}
          camera={{ fov: 40, near: 1, far: 8000, position: START_VIEW.position }}
          resize={{ scroll: false, debounce: 0 }}
          onPointerMissed={(event) => {
            if (event.button === 0) useStudio.getState().select(null)
          }}
        >
          <Aside covered={covered} />
          <ViewControls ref={viewRef} />
          <Contents />
          <Playback />
          <Overlays />
          {editable && <Gizmo active={onGizmo} />}
        </Canvas>
      </Drawing>
    </div>
  )
}
