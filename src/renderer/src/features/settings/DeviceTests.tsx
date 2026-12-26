import { useEffect, useRef, useState } from 'react'
import { CAMERA_RESOLUTIONS } from '@shared/camera'
import { Button } from '@/components/Button'
import { loudness } from '@/lib/level'
import { describeMediaError, openDevice } from '@/lib/media'
import { useSystem } from '@/stores/system'

/** Holds a device while it is tested, and lets go when the test, the device or the page changes. */
function useTest(kind: 'video' | 'audio', deviceId: string, constraints: MediaTrackConstraints): {
  stream: MediaStream | null
  on: boolean
  error: string | null
  toggle: () => void
} {
  const allowed = useSystem((state) => state.settings[kind === 'video' ? 'allowCamera' : 'allowMicrophone'])
  const [on, setOn] = useState(false)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const wanted = JSON.stringify(constraints)
  useEffect(() => {
    if (!on || !allowed) return
    let current = true
    let opened: MediaStream | null = null
    openDevice(kind, deviceId, JSON.parse(wanted) as MediaTrackConstraints).then(
      (next) => {
        opened = next
        if (current) setStream(next)
        else for (const track of next.getTracks()) track.stop()
      },
      (problem: unknown) => {
        if (!current) return
        setError(describeMediaError(problem, kind === 'video' ? 'camera' : 'microphone'))
        setOn(false)
      }
    )
    return () => {
      current = false
      for (const track of opened?.getTracks() ?? []) track.stop()
      setStream(null)
    }
  }, [on, allowed, kind, deviceId, wanted])
  return {
    stream, on: on && allowed, error: allowed ? error : `The ${kind === 'video' ? 'camera' : 'microphone'} is switched off under Privacy.`,
    toggle: () => {
      setError(null)
      setOn(!on)
    }
  }
}

const Problem = ({ children }: { children: string }): React.JSX.Element => (
  <p role="alert" className="text-sm text-amber">
    {children}
  </p>
)

export function MicrophoneTest(): React.JSX.Element {
  const microphoneId = useSystem((state) => state.settings.microphoneId)
  const { stream, on, error, toggle } = useTest('audio', microphoneId, {})
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!stream) return
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    context.createMediaStreamSource(stream).connect(analyser)
    const wave = new Float32Array(analyser.fftSize)
    let request = 0
    const draw = (): void => {
      if (barRef.current) barRef.current.style.transform = `scaleX(${Math.min(1, loudness(analyser, wave))})`
      request = requestAnimationFrame(draw)
    }
    draw()
    return () => {
      cancelAnimationFrame(request)
      void context.close()
    }
  }, [stream])
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4">
        <Button className="shrink-0 py-1.5! text-sm" onClick={toggle}>
          {on ? 'Stop' : 'Test the microphone'}
        </Button>
        {on && (
          <div className="min-w-0 flex-1">
            <p className="mb-1.5 text-sm text-mute">Say something. The bar should move.</p>
            <div role="img" aria-label="How loud it is" className="h-1.5 overflow-hidden rounded-full bg-raised">
              <div ref={barRef} className="h-full origin-left bg-cyan" style={{ transform: 'scaleX(0)' }} />
            </div>
          </div>
        )}
      </div>
      {error && <Problem>{error}</Problem>}
    </div>
  )
}

export function CameraTest(): React.JSX.Element {
  const { cameraId, cameraResolution, cameraMirrored } = useSystem((state) => state.settings)
  const size = CAMERA_RESOLUTIONS.find(({ id }) => id === cameraResolution)
  const { stream, on, error, toggle } = useTest('video', cameraId, size ? { width: { ideal: size.width }, height: { ideal: size.height } } : {})
  const videoRef = useRef<HTMLVideoElement>(null)
  const [real, setReal] = useState('')
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream
    setReal('')
  }, [stream])
  return (
    <div className="space-y-2">
      <Button className="py-1.5! text-sm" onClick={toggle}>
        {on ? 'Stop' : 'Test the camera'}
      </Button>
      {on && (
        <figure className="animate-enter">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            aria-label="Test picture"
            onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight } }) => setReal(`${videoWidth} × ${videoHeight}`)}
            className={`aspect-video w-full max-w-sm rounded-xl border border-line bg-hull object-contain ${cameraMirrored ? '-scale-x-100' : ''}`}
          />
          <figcaption className="mt-1.5 text-sm text-mute">{real ? `Your camera delivers ${real}. This picture goes nowhere.` : 'Opening the camera'}</figcaption>
        </figure>
      )}
      {error && <Problem>{error}</Problem>}
    </div>
  )
}
