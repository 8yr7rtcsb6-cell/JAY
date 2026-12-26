import { useCallback, useRef, useState } from 'react'
import { AssetShelf } from '@/features/assets/AssetShelf'
import { DropZone } from '@/features/assets/DropZone'
import { ImportStatus } from '@/features/assets/ImportStatus'
import { HandControls } from '@/features/hands/HandControls'
import { HandCursors } from '@/features/hands/HandCursors'
import { HandLayer } from '@/features/hands/HandLayer'
import { HandPanel } from '@/features/hands/HandPanel'
import { CameraControls, CameraOff, CameraToggle, FeedInfo } from '@/features/vision/CameraControls'
import { CameraLayer } from '@/features/vision/CameraLayer'
import { useFullscreen } from '@/lib/useFullscreen'
import { useGrab } from '@/stores/grab'
import { useStudio } from '@/stores/studio'
import { useSystem } from '@/stores/system'
import { useVision } from '@/stores/vision'
import { Inspector } from './Inspector'
import { ObjectLibrary } from './ObjectLibrary'
import { useShortcuts } from './shortcuts'
import { Toolbar } from './Toolbar'
import { WorkspaceLayer, type WorkspaceHandle } from './WorkspaceLayer'

export type StageView = 'dashboard' | 'vision' | 'studio'

function EmptyHint(): React.JSX.Element | null {
  const empty = useStudio((state) => state.objects.length === 0)
  if (!empty) return null
  return (
    <p className="pointer-events-none absolute inset-x-0 top-1/4 animate-enter text-center text-mute">
      Pick a shape below, or drop a 3D file here
    </p>
  )
}

/**
 * The camera with the transparent 3D workspace on top of it. Three sections are
 * views of this one stage, so switching between them fades layers in and out
 * instead of rebuilding them.
 */
export function Stage({ view }: { view: StageView }): React.JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null)
  const [fullscreen, toggleFullscreen] = useFullscreen(stageRef)
  const videoRef = useRef<HTMLVideoElement>(null)
  const workspaceRef = useRef<WorkspaceHandle>(null)
  /** Studio shows the model on its own until the user asks for the camera behind it. */
  const [studioCamera, setStudioCamera] = useState(false)
  const [shelf, setShelf] = useState(false)
  const cameraBehind = view === 'dashboard' || (view === 'studio' && studioCamera)
  const editing = view === 'dashboard' || view === 'studio'
  const live = useVision((state) => state.live)
  const control = useSystem((state) => state.settings.hands.control)
  const handsOn = live && control && cameraBehind
  const holding = useGrab((state) => state.held !== null)
  const frame = useCallback((): void => workspaceRef.current?.frame(), [])
  useShortcuts(stageRef, { active: view !== 'vision', editable: editing, frame })

  const stage = (
    <div
      ref={stageRef}
      className="@container relative h-full overflow-hidden rounded-xl border border-line bg-[radial-gradient(circle_at_50%_38%,var(--color-raised),var(--color-abyss)_78%)] fullscreen:rounded-none fullscreen:border-0"
    >
      <CameraLayer
        videoRef={videoRef}
        visible={cameraBehind || view === 'vision'}
        dimmed={cameraBehind}
        whole={fullscreen}
      />
      <HandLayer videoRef={videoRef} use={view === 'vision' ? 'show' : cameraBehind ? 'control' : null} whole={fullscreen} />
      <WorkspaceLayer ref={workspaceRef} visible={view !== 'vision'} editable={editing} handsRef={handsOn ? videoRef : null} whole={fullscreen} />

      {editing && (
        <>
          <EmptyHint />
          {handsOn && <HandCursors />}
          {handsOn && (
            <div className={`absolute left-3 transition-[bottom] ${shelf ? 'bottom-56' : 'bottom-28'}`}>
              <HandControls />
            </div>
          )}
          <div className="absolute inset-x-3 top-3 flex justify-between gap-2">
            <Toolbar onFrame={frame} />
            <CameraToggle
              videoRef={videoRef}
              fullscreen={fullscreen}
              onFullscreen={toggleFullscreen}
              shown={cameraBehind}
              onShow={view === 'studio' ? setStudioCamera : undefined}
            />
          </div>
          {/* Faded while hands hold something, because it may be right behind the panel. */}
          <div
            className={`pointer-events-none absolute top-26 right-3 @2xl:top-17 flex items-start transition-opacity *:pointer-events-auto ${shelf ? 'bottom-56' : 'bottom-28'} ${holding ? 'opacity-25' : ''}`}
          >
            <Inspector studio={view === 'studio'} />
          </div>
          <div className="absolute inset-x-3 bottom-3">
            <ObjectLibrary shelf={shelf} onShelf={() => setShelf(!shelf)} />
          </div>
          <div className="pointer-events-none absolute inset-x-3 bottom-28 z-10 flex flex-col items-center gap-2 *:pointer-events-auto">
            <ImportStatus />
            {shelf && <AssetShelf />}
          </div>
        </>
      )}
      {view === 'vision' && (
        <>
          <CameraOff />
          <div className="absolute top-3 left-3">
            <FeedInfo />
          </div>
          <div className="absolute inset-x-3 bottom-3 space-y-2">
            <HandPanel />
            <CameraControls videoRef={videoRef} fullscreen={fullscreen} onFullscreen={toggleFullscreen} />
          </div>
        </>
      )}
    </div>
  )

  return (
    <DropZone
      className="h-full"
      disabled={!editing}
      hint="Drop to add to the workspace"
      placeAt={(x, y) => workspaceRef.current?.groundAt(x, y) ?? null}
    >
      {stage}
    </DropZone>
  )
}
