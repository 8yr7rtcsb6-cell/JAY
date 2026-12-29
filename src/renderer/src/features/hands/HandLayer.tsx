import { useEffect, useRef } from 'react'
import { createPalmHold } from '@/lib/hands/palm'
import { useChat } from '@/stores/chat'
import { useStudio } from '@/stores/studio'
import { token } from '@/lib/look'
import { startTracker, type Tracker } from '@/lib/hands/tracker'
import { useHands } from '@/stores/hands'
import { useSystem } from '@/stores/system'
import { useVision } from '@/stores/vision'
import { drawHands, type Colours } from './drawHands'

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>
  /** Vision shows what the hands do, the 3D workspace lets them move objects. */
  use: 'show' | 'control' | null
  whole: boolean
}

function readColours(): Colours {
  return { line: token('cyan'), joint: token('ink'), shadow: token('abyss') }
}

/** Follows the hands while the camera runs, and draws their joints over the picture. */
export function HandLayer({ videoRef, use, whole }: Props): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const trackerRef = useRef<Tracker | null>(null)
  const live = useVision((state) => state.live)
  const { enabled, control, skeleton, detection, tracking, card } = useSystem((state) => state.settings.hands)
  const mirrored = useSystem((state) => state.settings.cameraMirrored)
  // In the 3D workspace, hands that control nothing are only worth following to draw them.
  const wanted = use === 'show' ? enabled : use === 'control' && (control || (enabled && skeleton))
  const running = live && wanted

  useEffect(() => {
    const video = videoRef.current
    if (!running || !video) return
    const { begin, ready, receive, fail, end } = useHands.getState()
    begin()
    trackerRef.current = startTracker(video, { ...useSystem.getState().settings.hands, card }, {
      onReady: ready,
      onHands: (hands, at) => receive(hands, at, video.videoWidth / (video.videoHeight || 1)),
      onError: (error) => {
        console.error('Hand tracking stopped', error)
        fail('Hand tracking could not start. Turn it off and on to try again.')
      }
    })
    return () => {
      trackerRef.current?.stop()
      trackerRef.current = null
      if (useHands.getState().status) end()
    }
  }, [running, card, videoRef])

  useEffect(() => trackerRef.current?.setConfidence({ detection, tracking }), [detection, tracking])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !running || !skeleton) return
    const colours = readColours()
    const draw = (): void => {
      const { clientWidth: width, clientHeight: height } = canvas
      const { videoWidth = 0, videoHeight = 0 } = videoRef.current ?? {}
      const ratio = window.devicePixelRatio
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio)
        canvas.height = Math.round(height * ratio)
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const { hands, reading } = useHands.getState()
      if (!videoWidth || !videoHeight) return ctx.clearRect(0, 0, width, height)
      drawHands(ctx, hands, reading.hands, { width, height, videoWidth, videoHeight, whole, mirrored }, colours)
    }
    const stop = useHands.subscribe((state, before) => state.hands !== before.hands && draw())
    draw()
    return () => {
      stop()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [running, skeleton, whole, mirrored, videoRef])

  // An open palm does what the user chose for it. Off until they do.
  useEffect(() => {
    if (!running) return
    const isHeld = createPalmHold()
    return useHands.subscribe((state, before) => {
      if (state.hands === before.hands || !isHeld(state.reading, state.at)) return
      const { palm } = useSystem.getState().settings.hands.gestures
      if (palm === 'stop') useChat.getState().stop()
      else if (palm === 'undo' && use === 'control') useStudio.getState().undo()
    })
  }, [running, use])

  return <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
}
