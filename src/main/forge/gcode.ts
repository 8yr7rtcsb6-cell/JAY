import type { Finding, MachineKind, PathFacts, ToolPath } from '@shared/forge'
import { createRuleBook } from './rules'

export const MOST_BYTES = 150 * 1024 * 1024
const MOST_POINTS = 4_000_000
/** How far a chord may be from the arc it replaces. */
const ARC_SLACK = 0.05
/** What machines do when no speed was given yet, in mm per minute. */
const FIRST_FEED = 1500
const RAPID_FEED = 6000

/** Something the user should read. */
export class ForgeError extends Error {}

export interface Reading {
  facts: PathFacts
  findings: Finding[]
  path: ToolPath
}

/** Grows as needed, so a file of any length is read once. */
class Numbers<T extends Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>> {
  length = 0
  constructor(
    private list: T,
    private readonly make: (size: number) => T
  ) {}
  push(value: number): void {
    if (this.length === this.list.length) {
      const next = this.make(this.list.length * 2)
      next.set(this.list)
      this.list = next
    }
    this.list[this.length++] = value
  }
  done(): T {
    return this.list.slice(0, this.length) as T
  }
}
const floats = (size: number): Float32Array<ArrayBuffer> => new Float32Array(size)
const bytes = (size: number): Uint8Array<ArrayBuffer> => new Uint8Array(size)

class Bounds {
  min: [number, number, number] = [Infinity, Infinity, Infinity]
  max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  add(x: number, y: number, z: number): void {
    this.min = [Math.min(this.min[0], x), Math.min(this.min[1], y), Math.min(this.min[2], z)]
    this.max = [Math.max(this.max[0], x), Math.max(this.max[1], y), Math.max(this.max[2], z)]
  }
  get(): PathFacts['work'] {
    return this.min[0] === Infinity ? null : { min: this.min, max: this.max }
  }
}

/** "1d 2h 3m 4s", as slicers write it. */
export function readTime(text: string): number | null {
  const units: Record<string, number> = { d: 86_400, h: 3600, m: 60, s: 1 }
  const parts = [...text.matchAll(/(\d+)\s*([dhms])/g)]
  return parts.length === 0 ? null : parts.reduce((sum, [, count, unit]) => sum + Number(count) * (units[unit ?? 's'] ?? 0), 0)
}

function* linesOf(data: Uint8Array): Generator<{ text: string; end: number }> {
  const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  let from = 0
  while (from < buffer.length) {
    const found = buffer.indexOf(10, from)
    const end = found < 0 ? buffer.length : found
    // A line this long is no G-code, and the machine would cut it off at a place JAY can’t know.
    if (end - from > 4096 && buffer[from] !== 59) throw new ForgeError('This file has a line that is far too long for a machine. It doesn’t look like G-code.')
    yield { text: buffer.toString('latin1', from, Math.min(end, from + 4096)), end: end + 1 }
    from = end + 1
  }
}

/**
 * Reads a file the way a machine would, without a machine. It finds out where the tool goes, how hot
 * or strong it gets, and whether the file contains anything it shouldn’t.
 */
export function readGcode(data: Uint8Array, kind: MachineKind): Reading {
  if (data.length === 0) throw new ForgeError('This file is empty.')
  if (data.length > MOST_BYTES) throw new ForgeError('This file is larger than 150 MB, which is more than JAY can check.')
  if (data.subarray(0, 4096).includes(0)) throw new ForgeError('This isn’t a text file with G-code. Binary G-code can’t be checked, so save it as plain G-code.')

  const rules = createRuleBook(kind)
  const points = new Numbers(floats(4096), floats)
  const work = new Numbers(bytes(1024), bytes)
  const times = new Numbers(floats(1024), floats)
  const read = new Numbers(floats(1024), floats)
  let layers: number[] = []
  const workBounds = new Bounds()
  const travelBounds = new Bounds()

  let x = 0, y = 0, z = 0, e = 0
  let absolute = true, absoluteE = true, unit = 1
  let feed = FIRST_FEED, motion = -1, plane = 17
  let power = 0, on = false, gripping = false
  let seconds = 0, lines = 0, filament = 0, nozzle = 0, bed = 0, mostPower = 0
  let layerZ = NaN
  /** The slicer marks its layers itself, so lines that only clean the nozzle aren’t taken for one. */
  let marked = false
  let fresh = false
  let claimed: number | null = null
  let done = 0
  let known = false

  const add = (nx: number, ny: number, nz: number, working: boolean, rate: number): void => {
    if (work.length >= MOST_POINTS) throw new ForgeError('This file has more than four million moves, which is more than JAY can check.')
    const far = Math.hypot(nx - x, ny - y, nz - z)
    // Where the machine is at first isn’t known, so the way to the first point counts for nothing.
    if (known && rate > 0) seconds += (far / rate) * 60
    points.push(nx)
    points.push(ny)
    points.push(nz)
    work.push(working && known ? 1 : 0)
    times.push(seconds)
    read.push(done)
    if (working) {
      if (known) workBounds.add(x, y, z)
      workBounds.add(nx, ny, nz)
    }
    travelBounds.add(nx, ny, nz)
    known = true
    ;[x, y, z] = [nx, ny, nz]
  }

  for (const { text, end } of linesOf(data)) {
    lines++
    done = Math.min(1, end / data.length)
    const comment = text.indexOf(';')
    if (comment >= 0 && claimed === null) {
      const time = /(?:estimated printing time(?: \(normal mode\))?|total estimated time)\s*[=:]\s*(.+)$|^;TIME:(\d+)/.exec(text.slice(comment))
      if (time) claimed = time[2] ? Number(time[2]) : readTime(time[1] ?? '')
    }
    if (comment === 0 && /^;\s*(?:BEFORE_)?LAYER_CHANGE|^;LAYER:\d|^; CHANGE_LAYER/.test(text)) {
      if (!marked) layers = []
      ;[marked, fresh] = [true, true]
    }
    const code = (comment >= 0 ? text.slice(0, comment) : text)
      .replace(/"[^"]*"|\([^)]*\)/g, ' ')
      .replace(/\*\s*\d+\s*$/, '')
      .replace(/^\s*[Nn]\d+\s*/, '')
      .trim()
    if (!code || code === '%') continue
    if (rules.checkLine(code, lines)) continue
    // Text for a display or a host. It may contain any letter, so it isn’t read as commands.
    const message = /^M(?:117|118|486|62\d|\d{4,})\b/i.exec(code)
    if (message) {
      rules.check(message[0].toUpperCase(), {}, lines)
      continue
    }
    // Klipper’s commands are words, and what follows them isn’t in letters and numbers.
    const word = /^[A-Za-z_][A-Za-z_]+\w*/.exec(code)
    if (word) {
      rules.check(word[0].toUpperCase(), {}, lines)
      continue
    }

    const words: Record<string, number> = {}
    const codes: string[] = []
    for (const [, letter = '', value = ''] of code.matchAll(/([A-Za-z])\s*([-+]?(?:\d+\.?\d*|\.\d+))?/g)) {
      const name = letter.toUpperCase()
      if ((name === 'G' || name === 'M') && value === '') throw new ForgeError(`Line ${lines} has ${name} without a number.`)
      if (name === 'G' || name === 'M' || (name === 'T' && codes.length === 0)) codes.push(`${name}${name === 'T' ? value : Number(value)}`)
      // Text such as M117 Hello is no number. What counts is that the letter was there.
      else words[name] ??= value === '' ? NaN : Number(value)
    }
    for (const entry of codes) rules.check(entry, words, lines)
    if (words['F'] && words['F'] > 0) feed = words['F'] * unit
    const S = words['S'] ?? NaN

    let moves = codes.length === 0
    for (const entry of codes) {
      const [letter, number] = [entry[0], Number(entry.slice(1))]
      if (letter === 'G') {
        if (number >= 0 && number <= 3 && Number.isInteger(number)) {
          motion = number
          moves = true
        } else if (number === 28) {
          // Where home is depends on the machine, so the next move starts somewhere unknown.
          ;[x, y, z] = [0, 0, 0]
          known = false
        } else if (number === 4) seconds += Number.isFinite(S) ? S : (words['P'] || 0) / (kind === 'printer' ? 1000 : 1)
        else if (number >= 17 && number <= 19) plane = number
        else if (number === 20) unit = 25.4
        else if (number === 21) unit = 1
        else if (number === 90) [absolute, absoluteE] = [true, true]
        else if (number === 91) [absolute, absoluteE] = [false, false]
        else if (number === 92 || (number === 10 && words['L'] !== undefined)) {
          if (number === 92 && words['E'] !== undefined) e = words['E'] * unit
          if (words['E'] === undefined || ['X', 'Y', 'Z'].some((axis) => words[axis] !== undefined)) {
            throw new ForgeError(`Line ${lines} moves the machine’s zero point (G${number}). JAY can’t be sure where the tool would go after that.`)
          }
        }
      } else if (letter === 'M') {
        if (number === 82) absoluteE = true
        else if (number === 83) absoluteE = false
        else if ((number === 104 || number === 109) && S > nozzle) nozzle = S
        else if ((number === 140 || number === 190) && S > bed) bed = S
        else if (kind !== 'printer' && (number === 3 || number === 4)) on = true
        else if (kind !== 'printer' && number === 5) on = false
        else if (kind === 'arm' && number === 10) gripping = true
        else if (kind === 'arm' && number === 11) gripping = false
      }
    }
    // For a printer S belongs to heaters and fans. For the others it is the beam or the spindle.
    if (kind !== 'printer' && Number.isFinite(S) && (moves || codes.some((entry) => /^M[34]$/.test(entry)))) power = S
    if (on) mostPower = Math.max(mostPower, power)

    if (!moves || motion < 0) continue
    const goal = (axis: string, from: number): number => {
      const value = words[axis]
      if (value === undefined) return from
      if (!Number.isFinite(value)) throw new ForgeError(`Line ${lines} has ${axis} without a number.`)
      return absolute ? value * unit : from + value * unit
    }
    const [nx, ny, nz] = [goal('X', x), goal('Y', y), goal('Z', z)]
    const amount = words['E']
    const pushed = amount === undefined || !Number.isFinite(amount) ? 0 : absoluteE ? amount * unit - e : amount * unit
    if (amount !== undefined) e += pushed
    if (pushed > 0) filament += pushed
    const turning = motion >= 2
    if (nx === x && ny === y && nz === z && !turning && known) {
      if (pushed !== 0) seconds += (Math.abs(pushed) / feed) * 60
      continue
    }
    const working =
      kind === 'printer' ? pushed > 0 && (nx !== x || ny !== y) : kind === 'arm' ? gripping : on && power > 0 && motion !== 0
    if (kind === 'printer' && working && (marked ? fresh : nz !== layerZ)) {
      ;[layerZ, fresh] = [nz, false]
      layers.push(work.length)
    }
    // Printers take G0 at the given speed. Mills and lasers go as fast as they can.
    const rate = motion === 0 && kind !== 'printer' ? RAPID_FEED : feed
    if (!turning) {
      add(nx, ny, nz, working, rate)
      continue
    }
    if (plane !== 17) throw new ForgeError(`Line ${lines} has an arc that isn’t flat (G${plane}), which JAY can’t check.`)
    arc(words, { x, y, z }, [nx, ny, nz], motion === 2, unit, lines, (px, py, pz) => add(px, py, pz, working, rate))
  }

  const workSpace = workBounds.get()
  const findings = rules.findings()
  if (work.length === 0) throw new ForgeError('There are no moves in this file. It doesn’t look like G-code.')
  if (kind === 'printer') {
    if (nozzle > 320) findings.unshift({ level: 'stop', text: `It heats the nozzle to ${nozzle} °C, which is more than JAY will send.` })
    else if (nozzle === 0) findings.push({ level: 'look', text: 'It never heats the nozzle. The printer’s own start command may do that.' })
    if (bed > 130) findings.unshift({ level: 'stop', text: `It heats the bed to ${bed} °C, which is more than JAY will send.` })
  } else if (filament > 0) {
    findings.unshift({ level: 'stop', text: 'This file was made for a 3D printer.' })
  }
  return {
    facts: {
      work: workSpace,
      travel: travelBounds.get(),
      seconds: claimed ?? seconds,
      timeFrom: claimed === null ? 'distance' : 'slicer',
      layers: layers.length,
      lines,
      filament: filament / 1000,
      nozzle,
      bed,
      power: mostPower
    },
    findings,
    path: { points: points.done(), work: work.done(), times: times.done(), read: read.done(), layers: Uint32Array.from(layers) }
  }
}

/** Cuts an arc into short straight pieces. */
function arc(
  words: Record<string, number>,
  from: { x: number; y: number; z: number },
  [nx, ny, nz]: [number, number, number],
  clockwise: boolean,
  unit: number,
  line: number,
  add: (x: number, y: number, z: number) => void
): void {
  let cx: number
  let cy: number
  const radiusWord = words['R']
  if (radiusWord !== undefined) {
    const [dx, dy] = [nx - from.x, ny - from.y]
    const chord = Math.hypot(dx, dy)
    const radius = Math.abs(radiusWord * unit)
    if (chord === 0 || radius < chord / 2 - 0.01) throw new ForgeError(`Line ${line} has an arc that can’t exist.`)
    const side = Math.sqrt(Math.max(0, radius ** 2 - (chord / 2) ** 2)) / chord
    const turn = clockwise === radiusWord > 0 ? 1 : -1
    cx = from.x + dx / 2 + dy * side * turn
    cy = from.y + dy / 2 - dx * side * turn
  } else {
    cx = from.x + (words['I'] ?? 0) * unit
    cy = from.y + (words['J'] ?? 0) * unit
  }
  const radius = Math.hypot(from.x - cx, from.y - cy)
  if (!(radius > 0) || !Number.isFinite(radius)) throw new ForgeError(`Line ${line} has an arc that can’t exist.`)
  const start = Math.atan2(from.y - cy, from.x - cx)
  let sweep = Math.atan2(ny - cy, nx - cx) - start
  if (clockwise && sweep >= -1e-9) sweep -= 2 * Math.PI
  if (!clockwise && sweep <= 1e-9) sweep += 2 * Math.PI
  const step = 2 * Math.acos(Math.max(0, 1 - ARC_SLACK / radius))
  const count = Math.min(2000, Math.max(1, Math.ceil(Math.abs(sweep) / step)))
  for (let index = 1; index < count; index++) {
    const angle = start + (sweep * index) / count
    add(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), from.z + ((nz - from.z) * index) / count)
  }
  add(nx, ny, nz)
}

/** Turns moves’ seconds into the time that the slicer expects, for a simulation that ends when it should. */
export function stretchTimes(path: ToolPath, seconds: number): Float32Array<ArrayBuffer> {
  const last = path.times.at(-1) ?? 0
  return last > 0 ? path.times.map((time) => (time / last) * seconds) : path.times
}
