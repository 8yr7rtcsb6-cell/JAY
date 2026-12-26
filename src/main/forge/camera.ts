import type { Http, HttpAnswer } from './http'
import { ForgeError } from './gcode'
import { parseAddress } from './http'

const START = Buffer.from([0xff, 0xd8, 0xff])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const MOST = 12 * 1024 * 1024

/** The first whole picture in an endless MJPEG stream, which ends where the next part begins. */
function firstFrame(sofar: Buffer): Buffer | null {
  const start = sofar.indexOf(START)
  const end = start < 0 ? -1 : sofar.indexOf('\r\n--', start)
  return end < 0 ? null : sofar.subarray(start, end)
}

/**
 * One picture from a camera on the user’s network. It goes to the window and nowhere else: it isn’t
 * saved, and no AI model gets to see it.
 */
export async function takePicture(address: string, http: Http, own?: (address: URL) => Promise<HttpAnswer>): Promise<Uint8Array<ArrayBuffer>> {
  const url = parseAddress(address)
  const answer = own ? await own(url) : await http(url, { most: MOST, seconds: 8, until: (sofar) => firstFrame(sofar) !== null })
  if (answer.status === 401 || answer.status === 403) throw new ForgeError('The camera asks for a password, which JAY can’t give it.')
  if (answer.status !== 200) throw new ForgeError('The camera has no picture right now.')
  const stream = /^multipart\//i.test(answer.headers['content-type'] ?? '')
  const picture = stream ? firstFrame(answer.body) : answer.body
  if (!picture || !(picture.subarray(0, 3).equals(START) || picture.subarray(0, 4).equals(PNG))) {
    throw new ForgeError('There is no picture at this address. It has to be a JPEG or PNG snapshot, or an MJPEG stream.')
  }
  return new Uint8Array(picture)
}
