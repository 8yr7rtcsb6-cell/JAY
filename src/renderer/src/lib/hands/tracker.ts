import loaderUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'
import wasmUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url'
import modelUrl from '../../../../../resources/hands/hand_landmarker.task?url'
import type { Confidence, FromWorker, ToWorker, TrackedHand } from './types'

/** The model looks at 224 pixels in the end, so more would only cost time. */
const FRAME_WIDTH = 640

export interface Tracker {
  setConfidence: (confidence: Confidence) => void
  stop: () => void
}

interface Listener {
  onReady: () => void
  /** Hands in the picture that was taken at `at`, on the clock of `performance.now()`. */
  onHands: (hands: TrackedHand[], at: number) => void
  onError: (error: unknown) => void
}

/** Follows the hands in a playing video. Pictures stay in memory and are dropped once looked at. */
export function startTracker(video: HTMLVideoElement, confidence: Confidence, listener: Listener): Tracker {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const send = (message: ToWorker, transfer: Transferable[] = []): void => worker.postMessage(message, transfer)
  const absolute = (url: string): string => new URL(url, document.baseURI).href
  let stopped = false
  let waiting = 0

  const fail = (error: unknown): void => {
    if (stopped) return
    stop()
    listener.onError(error)
  }
  // One picture at a time. A slow computer then skips some instead of falling behind.
  const next = (): void => {
    if (!stopped) waiting = video.requestVideoFrameCallback(() => void look())
  }
  const look = async (): Promise<void> => {
    const { videoWidth, videoHeight } = video
    if (!videoWidth) return next()
    try {
      const width = Math.min(FRAME_WIDTH, videoWidth)
      const at = performance.now()
      const frame = await createImageBitmap(video, {
        resizeWidth: width,
        resizeHeight: Math.round((width * videoHeight) / videoWidth)
      })
      if (stopped) frame.close()
      else send({ type: 'frame', frame, at }, [frame])
    } catch {
      // The camera is just switching. The next picture will do.
      next()
    }
  }
  function stop(): void {
    stopped = true
    video.cancelVideoFrameCallback(waiting)
    worker.terminate()
  }

  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (stopped) return
    if (data.type === 'error') return fail(data.message)
    if (data.type === 'ready') listener.onReady()
    else listener.onHands(data.hands, data.at)
    next()
  }
  worker.onerror = (event) => fail(event.message)
  send({
    type: 'start',
    loader: absolute(loaderUrl),
    wasm: absolute(wasmUrl),
    model: absolute(modelUrl),
    confidence
  })

  return { setConfidence: (next) => send({ type: 'confidence', confidence: next }), stop }
}
