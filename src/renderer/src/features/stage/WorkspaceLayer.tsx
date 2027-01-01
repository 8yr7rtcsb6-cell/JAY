import { useImperativeHandle, useRef, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { NeutralToneMapping } from 'three'
import { Drawing } from '@/components/Drawing'
import { useDrawnLight, useQuality } from '@/lib/look'
import { draggedAsset } from '@/features/assets/dragAsset'
import { useAssets } from '@/stores/assets'
import { hasWebGl, trustShaders } from '@/lib/webgl'
import { useStudio } from '@/stores/studio'
import { useGrab } from '@/stores/grab'
import { Gizmo } from './Gizmo'
import { HandGrab } from './HandGrab'
import type { GlowKind } from './Glow'
import { draggedKind } from './ObjectLibrary'
import { SceneNode } from './SceneNode'
import { Surroundings } from './Surroundings'
import { childrenOf } from './tree'
import { CONTENT, START_VIEW, ViewControls, type ViewHandle } from './ViewControls'

/** Every shadow map takes one of the few textures a material can use. */
const MOST_CASTING_LAMPS = 4

export type WorkspaceHandle = Pick<ViewHandle, 'frame' | 'groundAt'>

interface Props {
  ref: React.Ref<WorkspaceHandle>
  visible: boolean
  /** Off in Forge, where the model is only inspected. */
  editable: boolean
  /** The camera whose picture the hands are in, while they may move objects. */
  handsRef: React.RefObject<HTMLVideoElement | null> | null
  /** Whether the whole camera picture is shown, or it fills the stage. */
  whole: boolean
}

function Contents({ editable }: { editable: boolean }): React.JSX.Element {
  const objects = useStudio((state) => state.objects)
  const light = useDrawnLight(useStudio((state) => state.light))
  const selectedIds = useStudio((state) => state.selectedIds)
  const hover = useGrab((state) => state.hover)
  const glowing: Partial<Record<string, GlowKind>> = {}
  if (editable && hover) glowing[hover] = 'hover'
  if (editable) for (const id of selectedIds) glowing[id] = 'selected'
  const casting = objects.filter(({ kind }) => kind === 'lamp').slice(0, MOST_CASTING_LAMPS)
  return (
    <>
      <Surroundings light={light} />
      <group name={CONTENT}>
        {childrenOf(objects, null).map((object) => (
          <SceneNode
            key={object.id}
            object={object}
            objects={objects}
            shadows={light.shadows}
            casting={casting.map(({ id }) => id)}
            selectable={editable}
            glowing={glowing}
          />
        ))}
      </group>
    </>
  )
}

/** The 3D workspace on a transparent canvas. It draws only when something changed. */
export function WorkspaceLayer({ ref, visible, editable, handsRef, whole }: Props): React.JSX.Element {
  const viewRef = useRef<ViewHandle>(null)
  /** Whether the pointer is on a handle, so a click there doesn't select what is behind it. */
  const onGizmo = useRef(false)
  const pressedGizmo = useRef(false)
  const [works] = useState(hasWebGl)
  const { pixels, smooth, sun } = useQuality()

  const frame = (): void => viewRef.current?.frame()
  const groundAt: ViewHandle['groundAt'] = (x, y) => viewRef.current?.groundAt(x, y) ?? null
  useImperativeHandle(ref, () => ({ frame, groundAt }), [])

  const onDrop = (event: React.DragEvent): void => {
    if (!editable) return
    const kind = draggedKind(event.dataTransfer)
    const asset = draggedAsset(event.dataTransfer)
    if (!kind && !asset) return
    event.preventDefault()
    const point = viewRef.current?.groundAt(event.clientX, event.clientY) ?? undefined
    if (kind) useStudio.getState().add(kind, point)
    if (asset) void useAssets.getState().addToScene(asset, point)
  }

  return (
    <div
      inert={!visible}
      className={`absolute inset-0 transition-opacity duration-500 ${visible ? '' : 'opacity-0'}`}
    >
      {works ? (
        <div
          role="application"
          aria-label="3D workspace"
          tabIndex={0}
          onPointerDownCapture={(event) => {
            event.currentTarget.focus()
            pressedGizmo.current = onGizmo.current
          }}
          onClickCapture={(event) => pressedGizmo.current && event.stopPropagation()}
          onDragOver={(event) => editable && event.preventDefault()}
          onDrop={onDrop}
          className="absolute inset-0 -outline-offset-2"
        >
          <Drawing>
            <Canvas
              frameloop="demand"
              shadows={sun > 0 && 'percentage'}
              dpr={[...pixels]}
              onCreated={({ gl }) => trustShaders(gl)}
              gl={{ alpha: true, stencil: true, antialias: smooth, toneMapping: NeutralToneMapping }}
              camera={{ fov: 40, near: 1, far: 4000, position: START_VIEW.position }}
              resize={{ scroll: false, debounce: 0 }}
              onPointerMissed={(event) => {
                if (editable && event.button === 0) useStudio.getState().select(null)
              }}
            >
              <ViewControls ref={viewRef} />
              <Contents editable={editable} />
              {editable && <Gizmo active={onGizmo} />}
              {editable && handsRef && <HandGrab videoRef={handsRef} whole={whole} />}
            </Canvas>
          </Drawing>
        </div>
      ) : (
        <p role="alert" className="absolute inset-0 grid place-items-center p-10 text-center text-amber">
          The 3D workspace needs WebGL, and this computer’s graphics driver doesn’t offer it.
        </p>
      )}
    </div>
  )
}
