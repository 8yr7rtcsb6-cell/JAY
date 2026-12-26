import { useEffect, useRef } from 'react'
import { CAMERA_RESOLUTIONS } from '@shared/camera'
import { describeMediaError, openDevice } from '@/lib/media'
import { useSystem } from '@/stores/system'
import { useVision } from '@/stores/vision'

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>
  visible: boolean
  /** Darkens the picture so the 3D workspace on top stays readable. */
  dimmed: boolean
  /** Shows every edge of the picture instead of filling the space. */
  whole: boolean
}

export function CameraLayer({ videoRef, visible, dimmed, whole }: Props): React.JSX.Element {
  const { enabled, live } = useVision()
  const { cameraId, cameraMirrored: mirrored, cameraResolution } = useSystem((state) => state.settings)
  const allowed = useSystem((state) => state.settings.allowCamera)
  const running = enabled && visible && allowed
  const streamRef = useRef<MediaStream | null>(null)

  // The camera is released as soon as no view shows it.
  useEffect(() => {
    if (!running) return
    let cancelled = false
    const size = CAMERA_RESOLUTIONS.find(({ id }) => id === cameraResolution)
    const release = (): void => {
      for (const track of streamRef.current?.getTracks() ?? []) track.stop()
      streamRef.current = null
      useVision.setState({ live: false })
    }
    const start = async (): Promise<void> => {
      try {
        const stream = await openDevice('video', cameraId, {
          width: { ideal: size?.width },
          height: { ideal: size?.height }
        })
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        streamRef.current = stream
        const [track] = stream.getVideoTracks()
        track?.addEventListener('ended', () => {
          useVision.setState({ enabled: false, error: 'The camera was disconnected.' })
        })
        const { deviceId = '', width = 0, height = 0, frameRate = 0 } = track?.getSettings() ?? {}
        const maxHeight = track?.getCapabilities().height?.max
        useVision.setState({
          feed: { deviceId, width, height, frameRate, ...(maxHeight ? { maxHeight } : {}) }
        })
        if (videoRef.current) videoRef.current.srcObject = stream
      } catch (error) {
        if (!cancelled) {
          useVision.setState({ enabled: false, error: describeMediaError(error, 'camera') })
        }
      }
    }
    void start()
    return () => {
      cancelled = true
      release()
    }
  }, [running, cameraId, cameraResolution, videoRef])

  return (
    <div
      className={`absolute inset-0 transition-opacity duration-500 ${running && live ? '' : 'opacity-0'}`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-label="Live camera"
        onPlaying={() => useVision.setState({ live: true })}
        className={`size-full ${whole ? 'object-contain' : 'object-cover'} transition-transform duration-500 ${mirrored ? '-scale-x-100' : ''}`}
      />
      <div
        className={`absolute inset-0 bg-abyss/45 transition-opacity duration-500 ${dimmed ? '' : 'opacity-0'}`}
      />
    </div>
  )
}
