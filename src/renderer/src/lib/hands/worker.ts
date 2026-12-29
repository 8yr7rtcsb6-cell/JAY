import { HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision'
import type { Confidence, FromWorker, Side, ToWorker, TrackedHand } from './types'

/**
 * Runs MediaPipe away from the interface, which would stutter otherwise. It uses the processor
 * unless the user wants the graphics card, which is usually busy with the AI models.
 */

const send = (message: FromWorker): void => self.postMessage(message)

const toOptions = ({ detection, tracking }: Confidence): object => ({
  minHandDetectionConfidence: detection,
  minHandPresenceConfidence: tracking,
  minTrackingConfidence: tracking
})

/** Two hands never share a side. When the model says so, the less certain one is the other hand. */
function toHands({ landmarks, worldLandmarks, handedness }: HandLandmarkerResult): TrackedHand[] {
  const found = landmarks.flatMap((points, index) => {
    const world = worldLandmarks[index]
    const label = handedness[index]?.[0]
    if (!world || !label) return []
    const side: Side = label.categoryName === 'Left' ? 'left' : 'right'
    return [{ side, score: label.score, points, world }]
  })
  found.sort((a, b) => b.score - a.score)
  const [first, second] = found
  if (first && second?.side === first.side) second.side = first.side === 'left' ? 'right' : 'left'
  const plain = ({ x, y, z }: { x: number; y: number; z: number }): { x: number; y: number; z: number } => ({ x, y, z })
  return found.map(({ side, points, world }) => ({ side, points: points.map(plain), world: world.map(plain) }))
}

let landmarker: HandLandmarker | undefined

async function receive(message: ToWorker): Promise<void> {
  if (message.type === 'start') {
    const create = (delegate: 'CPU' | 'GPU'): Promise<HandLandmarker> =>
      HandLandmarker.createFromOptions(
        { wasmLoaderPath: message.loader, wasmBinaryPath: message.wasm },
        {
          baseOptions: { modelAssetPath: message.model, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          ...toOptions(message.confidence)
        }
      )
    landmarker = message.card
      ? await create('GPU').catch((error: unknown) => {
          console.warn('The graphics card can’t follow hands here, so the processor does', error)
          return create('CPU')
        })
      : await create('CPU')
    return send({ type: 'ready' })
  }
  if (message.type === 'confidence') return void (await landmarker?.setOptions(toOptions(message.confidence)))
  try {
    const result = landmarker?.detectForVideo(message.frame, message.at)
    send({ type: 'hands', hands: result ? toHands(result) : [], at: message.at })
  } finally {
    message.frame.close()
  }
}

self.onmessage = (event: MessageEvent<ToWorker>): void => {
  receive(event.data).catch((error: unknown) => send({ type: 'error', message: String(error) }))
}
