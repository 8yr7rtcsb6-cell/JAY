import { tidy } from './stageCommands'

const CAMERA = String.raw`(?:the |my )?(?:web ?cam|camera)`
const ON = new RegExp(String.raw`^(?:(?:activate|enable|start|open|switch on|turn on|show)(?: me)? ${CAMERA}|(?:turn|switch) ${CAMERA} on)$`)
const OFF = new RegExp(String.raw`^(?:(?:deactivate|disable|stop|close|switch off|turn off|hide) ${CAMERA}|(?:turn|switch) ${CAMERA} off)$`)

export interface CameraRequest {
  on: boolean
  /** What else was asked for in the same sentence, or an empty text. */
  rest: string
}

/**
 * Reads "turn on my camera", also together with one more wish. Each half has to be the whole
 * request, so that talking about a camera never starts one.
 */
export function readCameraRequest(text: string): CameraRequest | null {
  const plain = tidy(text)
  const read = (words: string): boolean | null => (ON.test(words) ? true : OFF.test(words) ? false : null)
  const alone = read(plain)
  if (alone !== null) return { on: alone, rest: '' }
  for (const { index, 0: joint } of plain.matchAll(/ (?:and then|and|then) /g)) {
    const [before, after] = [plain.slice(0, index), plain.slice(index + joint.length)]
    const [first, second] = [read(before), read(after)]
    if (first !== null) return { on: first, rest: after }
    if (second !== null) return { on: second, rest: before }
  }
  return null
}
