import { CAMERA_RESOLUTIONS, MAX_PICTURES } from '@shared/camera'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { takePhoto, takePicture } from '@/lib/camera'
import { download } from '@/lib/download'
import { useDevices } from '@/lib/media'
import { usePictures } from '@/stores/pictures'
import { useSystem } from '@/stores/system'
import { useVision } from '@/stores/vision'

async function savePhoto(video: HTMLVideoElement, mirrored: boolean): Promise<void> {
  const photo = await takePhoto(video, mirrored)
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')
  if (photo) download(photo, `jay-photo-${stamp}.png`)
}

function CameraPicker(): React.JSX.Element | null {
  const cameras = useDevices('videoinput')
  const inUse = useVision((state) => state.feed?.deviceId)
  const update = useSystem((state) => state.updateSettings)
  if (cameras.length < 2) return null
  return (
    <select
      aria-label="Camera"
      value={inUse}
      onChange={(event) => void update({ cameraId: event.target.value })}
      className="field w-auto! max-w-44 py-1.5!"
    >
      {cameras.map((camera, index) => (
        <option key={camera.deviceId} value={camera.deviceId}>
          {camera.label || `Camera ${index + 1}`}
        </option>
      ))}
    </select>
  )
}

/** Leaves out what the running camera can't do. */
export function ResolutionSelect({ className = '' }: { className?: string }): React.JSX.Element {
  const wanted = useSystem((state) => state.settings.cameraResolution)
  const maxHeight = useVision((state) => state.feed?.maxHeight) ?? Infinity
  const update = useSystem((state) => state.updateSettings)
  return (
    <select
      aria-label="Resolution"
      value={wanted}
      onChange={(event) => {
        const next = CAMERA_RESOLUTIONS.find(({ id }) => id === event.target.value)
        if (next) void update({ cameraResolution: next.id })
      }}
      className={`field ${className}`}
    >
      {CAMERA_RESOLUTIONS.filter(({ id, height }) => height <= maxHeight || id === wanted).map(({ id }) => (
        <option key={id}>{id}</option>
      ))}
    </select>
  )
}

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>
  fullscreen: boolean
  onFullscreen: () => void
}

/** Adds the current picture to the next message. Nothing is sent yet. */
function ShowButton({ videoRef, compact }: { videoRef: Props['videoRef']; compact?: boolean }): React.JSX.Element {
  const live = useVision((state) => state.live)
  const count = usePictures((state) => state.attached.length)
  const full = count >= MAX_PICTURES
  const show = (): void => {
    const picture = videoRef.current && takePicture(videoRef.current)
    if (picture) usePictures.getState().attach(picture)
  }
  const title = full ? `A message takes up to ${MAX_PICTURES} pictures` : 'Adds this picture to your next message'
  if (compact) return <IconButton icon="look" label="Show JAY" title={title} disabled={!live || full} onClick={show} />
  return (
    <Button primary disabled={!live || full} title={title} onClick={show}>
      Show JAY
    </Button>
  )
}

/** On the whole screen the message box is out of sight, so this says where the picture went. */
function Waiting(): React.JSX.Element {
  const count = usePictures((state) => state.attached.length)
  return (
    <p role="status" className="px-2 text-sm text-mute">
      {count > 0 && `${count} ${count === 1 ? 'picture' : 'pictures'} ready for your next message`}
    </p>
  )
}

/** The bar under the Vision view while the camera is on. */
export function CameraControls({ videoRef, fullscreen, onFullscreen }: Props): React.JSX.Element | null {
  const { enabled, live, feed, toggle } = useVision()
  const mirrored = useSystem((state) => state.settings.cameraMirrored)
  const update = useSystem((state) => state.updateSettings)
  const tracking = useSystem((state) => state.settings.hands.enabled)
  const updateHands = useSystem((state) => state.updateHands)
  if (!enabled) return null
  return (
    <div className="glass mx-auto flex w-fit max-w-full animate-enter flex-wrap items-center justify-center gap-1 p-1.5">
      {feed && <CameraPicker />}
      {feed && <ResolutionSelect className="w-auto! py-1.5!" />}
      <IconButton
        icon="mirror"
        label="Mirror the picture"
        pressed={mirrored}
        onClick={() => void update({ cameraMirrored: !mirrored })}
      />
      <IconButton
        icon="hand"
        label="Follow my hands"
        pressed={tracking}
        onClick={() => void updateHands({ enabled: !tracking })}
      />
      <IconButton
        icon="photo"
        label="Save a photo"
        disabled={!live}
        onClick={() => videoRef.current && void savePhoto(videoRef.current, mirrored)}
      />
      <IconButton
        icon={fullscreen ? 'shrink' : 'expand'}
        label={fullscreen ? 'Leave full screen (Esc)' : 'Full screen'}
        onClick={onFullscreen}
      />
      <Button onClick={toggle}>Turn off</Button>
      <ShowButton videoRef={videoRef} />
      {fullscreen && <Waiting />}
    </div>
  )
}

/** What the camera really delivers. */
export function FeedInfo(): React.JSX.Element | null {
  const live = useVision((state) => state.live)
  const feed = useVision((state) => state.feed)
  if (!live || !feed) return null
  const rate = feed.frameRate > 0 ? `, ${Math.round(feed.frameRate)} fps` : ''
  return (
    <p className="glass w-fit animate-enter px-3 py-1.5 text-sm tabular-nums">
      {feed.width} × {feed.height}
      {rate}
    </p>
  )
}

interface ToggleProps extends Props {
  /** Whether this view shows the camera at all when it is on. */
  shown: boolean
  /** Where the camera is optional, the button shows and hides it instead of turning it off. */
  onShow?: (shown: boolean) => void
}

/** The camera behind the 3D workspace. */
export function CameraToggle({ videoRef, fullscreen, onFullscreen, shown, onShow }: ToggleProps): React.JSX.Element {
  const { enabled, live, error, toggle } = useVision()
  const on = enabled && shown
  const control = useSystem((state) => state.settings.hands.control)
  const updateHands = useSystem((state) => state.updateHands)
  const switchCamera = (): void => {
    onShow?.(!on)
    if (!onShow || !enabled) toggle()
  }
  /** Hands need the camera, so this turns it on too. */
  const switchHands = (): void => {
    const next = !(control && on)
    void updateHands({ control: next })
    if (next && !on) switchCamera()
  }
  return (
    <div className="relative">
      <div className="glass flex animate-enter gap-1 p-1">
        {live && <ShowButton compact videoRef={videoRef} />}
        <IconButton
          icon={fullscreen ? 'shrink' : 'expand'}
          label={fullscreen ? 'Leave full screen (Esc)' : 'Full screen'}
          onClick={onFullscreen}
        />
        <IconButton
          icon="hand"
          label={on ? 'Move objects with your hands' : 'Move objects with your hands (turns on the camera)'}
          pressed={control && on}
          onClick={switchHands}
        />
        <IconButton
          icon="camera"
          label={onShow ? 'Camera behind the 3D scene' : enabled ? 'Turn off camera' : 'Turn on camera'}
          pressed={on}
          onClick={switchCamera}
        />
      </div>
      {error && (
        <p role="alert" className="glass absolute top-14 right-0 z-10 w-60 p-3 text-sm text-amber">
          {error}
        </p>
      )}
    </div>
  )
}

/** Fills the Vision view while the camera is off. */
export function CameraOff(): React.JSX.Element | null {
  const { enabled, error, toggle } = useVision()
  if (enabled) return null
  return (
    <div className="absolute inset-0 grid animate-enter place-items-center p-10 text-center">
      <div>
        <h2 className="font-wide text-2xl font-semibold">The camera is off</h2>
        <p role="status" className={`mx-auto mt-2 max-w-sm ${error ? 'text-amber' : 'text-mute'}`}>
          {error ?? 'The video stays on this computer and isn’t recorded. JAY only looks at pictures you choose.'}
        </p>
        <Button primary onClick={toggle} className="mt-5">
          Turn on camera
        </Button>
      </div>
    </div>
  )
}
