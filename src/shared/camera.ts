/** What people can ask a camera for. It delivers the closest it has. */
export const CAMERA_RESOLUTIONS = [
  { id: '480p', width: 640, height: 480 },
  { id: '720p', width: 1280, height: 720 },
  { id: '1080p', width: 1920, height: 1080 },
  { id: '4K', width: 3840, height: 2160 }
] as const
export type CameraResolution = (typeof CAMERA_RESOLUTIONS)[number]['id']

export const MAX_PICTURES = 4
/** Longest side of a picture that a model gets, in pixels. Enough to read a label, and cheap to send. */
export const PICTURE_EDGE = 1280
/** Far more than a JPEG of that size needs. */
const MAX_PICTURE_LENGTH = 3_000_000

/** Pictures travel as base64 JPEG without a `data:` prefix. Every JPEG starts with these letters. */
export const isPicture = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_PICTURE_LENGTH &&
  value.startsWith('/9j/') &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(value)
