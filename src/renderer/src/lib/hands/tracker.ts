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
export function startTracker(video: HTMLVideoElement, { card, ...confidence }: Confidence & { card: boolean }, listener: Listener): Tracker {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const send = (message: ToWorker, transfer: Transferable[] = []): void => worker.postMessage(message, transfer)
  const absolute = (url: string): string => new URL(url, document.baseURI).href
  let stopped = false
  let waiting = 0
  /** Whether the camera delivered a picture nobody has looked at yet, and whether the worker has nothing to do. */
  let isFresh = false
  let isIdle = false

  const fail = (error: unknown): void => {
    if (stopped) return
    stop()
    listener.onError(error)
  }
  // One picture at a time. A slow computer then skips some instead of falling behind.
  // It takes the newest one right away, instead of waiting for the camera again after each.
  const next = (): void => {
    isIdle = true
    if (isFresh) void look()
  }
  const watch = (): void => {
    waiting = video.requestVideoFrameCallback(() => {
      watch()
      isFresh = true
      if (isIdle) void look()
    })
  }
  const look = async (): Promise<void> => {
    const { videoWidth, videoHeight } = video
    if (stopped) return
    isFresh = false
    if (!videoWidth) return
    isIdle = false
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

  watch()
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
    confidence,
    card
  })

  return { setConfidence: (next) => send({ type: 'confidence', confidence: next }), stop }
}
