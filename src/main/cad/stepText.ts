import { Refused } from './solid'

/** The text format of STEP files, ISO 10303-21: numbered entries that refer to each other. */

export interface Ref {
  readonly ref: number
}
export interface Word {
  readonly word: string
}
export interface Entry {
  readonly type: string
  readonly args: readonly Value[]
}
/** `null` stands for what a file leaves out. */
export type Value = number | string | Ref | Word | Entry | null | readonly Value[]

const DEEPEST = 60

/** Finds where each entry is, and reads one only when it is asked for. */
export class StepText {
  private readonly places = new Map<number, number>()
  private readonly read = new Map<number, readonly Entry[]>()
  private at = 0

  constructor(private readonly text: string) {
    const start = text.indexOf('DATA')
    const finder = /'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|#(\d+)\s*=/g
    finder.lastIndex = Math.max(0, start)
    for (let found = finder.exec(text); found; found = finder.exec(text)) if (found[1]) this.places.set(Number(found[1]), finder.lastIndex)
  }

  get numbers(): Iterable<number> {
    return this.places.keys()
  }

  /** The type an entry starts with, without reading all of it. */
  typeOf(id: number): string {
    const at = this.places.get(id)
    if (at === undefined) return ''
    return /^\s*\(?\s*([A-Z0-9_]*)/i.exec(this.text.slice(at, at + 120))?.[1]?.toUpperCase() ?? ''
  }

  /** An entry can be of several types at once. */
  parts(id: number): readonly Entry[] {
    const known = this.read.get(id)
    if (known) return known
    const at = this.places.get(id)
    if (at === undefined) throw new Refused('damaged-step')
    this.at = at
    this.skip()
    const parts: Entry[] = []
    if (this.text[this.at] === '(') {
      this.at++
      for (this.skip(); this.text[this.at] !== ')'; this.skip()) parts.push(this.entry(0))
    } else parts.push(this.entry(0))
    this.read.set(id, parts)
    return parts
  }

  private skip(): void {
    for (;;) {
      const code = this.text.charCodeAt(this.at)
      if (code <= 32) this.at++
      else if (code === 47 && this.text[this.at + 1] === '*') this.at = this.text.indexOf('*/', this.at) + 2 || this.text.length
      else return
    }
  }

  private entry(depth: number): Entry {
    this.skip()
    const word = this.match(/[A-Z_!][A-Z0-9_]*/iy).toUpperCase()
    this.skip()
    if (this.text[this.at] !== '(') throw new Refused('damaged-step')
    return { type: word, args: this.list(depth) }
  }

  private match(pattern: RegExp): string {
    pattern.lastIndex = this.at
    const [found] = pattern.exec(this.text) ?? []
    if (!found) throw new Refused('damaged-step')
    this.at += found.length
    return found
  }

  private list(depth: number): Value[] {
    if (depth > DEEPEST) throw new Refused('damaged-step')
    this.at++
    const values: Value[] = []
    for (;;) {
      this.skip()
      const char = this.text[this.at]
      if (char === ')') {
        this.at++
        return values
      }
      if (char === ',') this.at++
      else values.push(this.value(char, depth + 1))
    }
  }

  private value(char: string | undefined, depth: number): Value {
    switch (char) {
      case '(':
        return this.list(depth)
      case '#':
        this.at++
        return { ref: Number(this.match(/\d+/y)) }
      case "'":
        return decoded(this.match(/'(?:[^']|'')*'/y).slice(1, -1))
      case '"':
        return this.match(/"[^"]*"/y)
      case '.':
        return { word: this.match(/\.[A-Z0-9_]+\./iy).slice(1, -1).toUpperCase() }
      case '$':
      case '*':
        this.at++
        return null
      default: {
        if (char === undefined) throw new Refused('damaged-step')
        if (/[A-Z_!]/i.test(char)) return this.entry(depth)
        const number = Number(this.match(/[-+]?\d*\.?\d*(?:E[-+]?\d+)?/iy))
        if (!Number.isFinite(number)) throw new Refused('damaged-step')
        return number
      }
    }
  }
}

/** Characters beyond ASCII are written as numbers: `\X2\00FC\X0\` is ü. */
function decoded(raw: string): string {
  return plain(raw)
    .replaceAll("''", "'")
    .replace(/\\X2\\([0-9A-F]*)\\X0\\/gi, (_, hex: string) => (hex.match(/.{4}/g) ?? []).map((code) => String.fromCharCode(parseInt(code, 16))).join(''))
    .replace(/\\X4\\([0-9A-F]*)\\X0\\/gi, (_, hex: string) =>
      (hex.match(/.{8}/g) ?? []).map((code) => (parseInt(code, 16) < 0x110000 ? String.fromCodePoint(parseInt(code, 16)) : '')).join('')
    )
    .replace(/\\X\\([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\S\\(.)/g, (_, char: string) => String.fromCharCode(char.charCodeAt(0) + 128))
    .replaceAll('\\\\', '\\')
}

/** Some programs write names as UTF-8, although the format has no place for that. */
function plain(text: string): string {
  if (!/[\x80-\xff]/.test(text)) return text
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(text, 'latin1'))
  } catch {
    return text
  }
}
