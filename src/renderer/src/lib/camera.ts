import { PICTURE_EDGE } from '@shared/camera'

/** A picture that may be shown to a model. It lives in memory only. */
export interface Picture {
  id: string
  /** Base64 JPEG. */
  data: string
  width: number
  height: number
}

function draw(video: HTMLVideoElement, edge: number, mirrored: boolean): HTMLCanvasElement | null {
  const { videoWidth, videoHeight } = video
  const scale = Math.min(1, edge / Math.max(videoWidth, videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(videoWidth * scale)
  canvas.height = Math.round(videoHeight * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx || canvas.width === 0) return null
  if (mirrored) {
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** The whole frame for a model: smaller, and never mirrored, or it couldn't read text. */
export function takePicture(video: HTMLVideoElement): Picture | null {
  const canvas = draw(video, PICTURE_EDGE, false)
  if (!canvas) return null
  const data = canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
  return data ? { id: crypto.randomUUID(), data, width: canvas.width, height: canvas.height } : null
}

/** A photo in full resolution, the way it looks on screen. */
export function takePhoto(video: HTMLVideoElement, mirrored: boolean): Promise<Blob | null> {
  const canvas = draw(video, Infinity, mirrored)
  return new Promise((resolve) => (canvas ? canvas.toBlob(resolve, 'image/png') : resolve(null)))
}

export const pictureUrl = ({ data }: Picture): string => `data:image/jpeg;base64,${data}`
