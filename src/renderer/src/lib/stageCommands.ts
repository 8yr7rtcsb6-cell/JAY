import type { ShapeKind } from '@shared/scene'
import { COLORS, type Command, type Layout } from '@shared/workspace'

export type Direction = 'left' | 'right' | 'up' | 'down' | 'back' | 'forward'
/** `it` is the selection. */
export type Target = { type: 'it' } | { type: 'all' } | { type: 'name'; name: string }

/** The new look, in the words of a `paint` command. */
type Look = Omit<Command<'paint'>, 'do' | 'what'>
export type Side = 'width' | 'height' | 'depth' | 'across' | 'long'
export interface SideLength {
  side: Side
  /** Millimetres. */
  length: number
  /** 1 adds the length to what is there, and -1 takes it away. */
  change?: 1 | -1
}

export type StageCommand =
  | { do: 'select'; target: Target | null }
  | { do: 'create'; count: number; layout: Layout | null; object: Omit<Command<'create'>, 'do'> }
  | { do: 'size'; target: Target; sides: SideLength[] }
  | { do: 'arrange'; target: Target; layout: Layout; gap: number | null }
  | { do: 'move'; target: Target; direction: Direction; distance: number | null }
  | { do: 'turn'; target: Target; axis: 'x' | 'y' | 'z'; degrees: number }
  | { do: 'resize'; target: Target; factor: number }
  | { do: 'paint'; target: Target; look: Look; label: string }
  | { do: 'ground' | 'duplicate' | 'remove' | 'group' | 'ungroup' | 'assemble' | 'explode' | 'collapse'; target: Target }
  /** Something from the asset library. */
  | { do: 'add'; name: string }
  | { do: 'undo' | 'redo' }

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** "two hundred and fifty" → "250". Digits stay as they are. */
function withDigits(text: string): string {
  const words = text.split(' ')
  const out: string[] = []
  let sum: number | null = null
  const flush = (): void => {
    if (sum !== null) out.push(String(sum))
    sum = null
  }
  for (const [index, word] of words.entries()) {
    const small = SMALL.indexOf(word)
    const ten = TENS.indexOf(word, 2)
    if (small >= 0) sum = (sum ?? 0) + small
    else if (ten >= 0) sum = (sum ?? 0) + ten * 10
    else if (word === 'hundred') sum = (sum ?? 1) * 100
    else if (word !== 'and' || sum === null || ![...SMALL, ...TENS].includes(words[index + 1] ?? '')) {
      flush()
      out.push(word)
    }
  }
  flush()
  return out.join(' ')
}

export function tidy(text: string): string {
  const plain = text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/%/g, ' percent')
    .replace(/°/g, ' degrees')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/[,!?;:"]|\.(?!\d)/g, ' ')
    .replace(/-/g, ' ')
    .replace(/(\d) ?[x×] ?(?=\d)/g, '$1 by ')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:hey|ok|okay|hi) )?(?:jay|jey|jade) /, '')
    .replace(/^(?:(?:please|now|then|and|ok|okay) )+/, '')
    .replace(/^(?:can|could|would|will) you (?:please )?/, '')
    .replace(/(?: (?:please|now|thanks|thank you|jay))+$/, '')
  return withDigits(plain)
}

const NUMBER = String.raw`(\d+(?:\.\d+)?|a|an|half a)`
const LENGTHS: Record<string, number> = { mm: 1, millimetre: 1, millimeter: 1, cm: 10, centimetre: 10, centimeter: 10, inch: 25.4, inche: 25.4, meter: 1000, metre: 1000 }
const LENGTH = String.raw`(?:${NUMBER} ?(mm|millimet(?:re|er)|cm|centimet(?:re|er)|inche?|met(?:re|er))s?)`
const DIRECTIONS: Record<string, Direction> = {
  left: 'left', right: 'right', up: 'up', upward: 'up', upwards: 'up', higher: 'up', down: 'down', downward: 'down', downwards: 'down', lower: 'down',
  back: 'back', backward: 'back', backwards: 'back', away: 'back', 'further away': 'back',
  forward: 'forward', forwards: 'forward', closer: 'forward', nearer: 'forward', 'towards me': 'forward', 'toward me': 'forward'
}
const DIRECTION = String.raw`(?:to (?:the|my) )?(${Object.keys(DIRECTIONS).toSorted((a, b) => b.length - a.length).join('|')})`

const LOOKS: Record<string, Look> = {
  ...Object.fromEntries(Object.entries(COLORS).map(([name, color]) => [name, { color }])),
  matte: { finish: 'matte' }, matt: { finish: 'matte' }, plastic: { finish: 'plastic' }, shiny: { finish: 'glossy' }, glossy: { finish: 'glossy' },
  metal: { finish: 'metal' }, metallic: { finish: 'metal' }, glass: { finish: 'glass' }, transparent: { opacity: 0.35 }, 'see through': { opacity: 0.35 },
  solid: { opacity: 1, wireframe: false }, opaque: { opacity: 1 }, wireframe: { wireframe: true }
}
const SHAPES: Record<string, ShapeKind> = {
  box: 'box', cube: 'box', sphere: 'sphere', ball: 'sphere', cylinder: 'cylinder', cone: 'cone', pyramid: 'pyramid', wedge: 'wedge', ramp: 'wedge',
  hexagon: 'prism', prism: 'prism', dome: 'dome', capsule: 'capsule', ring: 'torus', torus: 'torus', donut: 'torus', doughnut: 'torus', tube: 'tube', pipe: 'tube', gear: 'gear', cog: 'gear'
}

function targetOf(words: string | undefined): Target {
  const name = (words ?? '').trim()
  if (/^(?:it|this|that|them|these|those|(?:(?:the|this|that|these|those|all) )?(?:the )?(?:selected )?(?:selection|object|model|one|thing|part|piece|component|shape)s?)?$/.test(name)) return { type: 'it' }
  if (/^(?:everything|all|all of (?:it|them)|the whole (?:scene|thing))$/.test(name)) return { type: 'all' }
  return { type: 'name', name: name.replace(/^(?:the|my|this|that) /, '') }
}

const lengthOf = (count = '1', unit = 'mm'): number => amount(count) * (LENGTHS[unit.replace(/s$/, '')] ?? 1)
const amount = (text: string): number => (text === 'half a' ? 0.5 : text === 'a' || text === 'an' ? 1 : Number(text))

type Rule = [RegExp, (words: (string | undefined)[]) => StageCommand | null]
const rule = (pattern: string, build: Rule[1]): Rule => [new RegExp(`^${pattern}$`), build]
/** The words between a verb and what follows. As few as possible. */
const WHAT = String.raw`(?: (.+?))?`

const SIDES: Record<string, Side> = {
  tall: 'height', high: 'height', height: 'height', wide: 'width', width: 'width', deep: 'depth', depth: 'depth', long: 'long', length: 'long',
  across: 'across', 'in diameter': 'across', diameter: 'across'
}
const HOW = String.raw`(tall|high|wide|deep|long|across|in diameter)`
/** "50 mm taller" adds, "50 mm shorter" takes away. */
const COMPARED: Record<string, [Side, 1 | -1]> = {
  taller: ['height', 1], higher: ['height', 1], shorter: ['height', -1], wider: ['width', 1], narrower: ['width', -1], deeper: ['depth', 1], longer: ['long', 1]
}
const LAYOUT_NAMES: Record<string, Layout> = { row: 'row', line: 'row', stack: 'stack', tower: 'stack', pile: 'stack', grid: 'grid', circle: 'circle', ring: 'circle' }
const LAYOUT = Object.keys(LAYOUT_NAMES).join('|')

function sized(what: string | undefined, sides: [side: string | undefined, count?: string, unit?: string][]): StageCommand {
  const known = sides.flatMap(([side = '', count, unit]) => (SIDES[side] ? [{ side: SIDES[side], length: lengthOf(count, unit) }] : []))
  return { do: 'size', target: targetOf(what), sides: known }
}

const arrange = (what: string | undefined, layout: Layout, count?: string, unit?: string): StageCommand => ({
  do: 'arrange', target: targetOf(what), layout, gap: count ? lengthOf(count, unit) : null
})
const APART = String.raw`(?: (?:with )?${LENGTH} (?:apart|between(?: them)?|gaps?))?`

const RULES: Rule[] = [
  rule('(?:(?:show|give)(?: me)? |make |create |open )?(?:an? |the )?exploded view(?: (?:of|for) (.+))?', ([what]) => ({ do: 'explode', target: targetOf(what) })),
  rule('(?:explode (.+)|take (.+) apart|pull (.+) apart)', ([a, b, c]) => ({ do: 'explode', target: targetOf(a ?? b ?? c) })),
  rule('(?:close|end|leave|stop|exit|hide|undo) (?:the )?exploded view', () => ({ do: 'collapse', target: { type: 'all' } })),
  rule('(?:put (.+) back together|(?:reassemble|collapse) (.+))', ([a, b]) => ({ do: 'collapse', target: targetOf(a ?? b) })),
  rule('(?:assemble (.+?)(?: together)?|put (.+) together|join (.+?)(?: together)?)', ([a, b, c]) => ({ do: 'assemble', target: targetOf(a ?? b ?? c) })),
  rule(String.raw`(?:arrange|put|place|set|lay out|line up|align)${WHAT} (?:up )?(?:in|into|as|on)(?: an?)? (${LAYOUT})${APART}`, ([what, layout = '', count, unit]) => arrange(what, LAYOUT_NAMES[layout] ?? 'row', count, unit)),
  rule(String.raw`(?:line up (.+?)|line (.+?) up)${APART}`, ([a, b, count, unit]) => arrange(a ?? b, 'row', count, unit)),
  rule(String.raw`(?:stack|pile up) (.+?)(?: up)?`, ([what]) => arrange(what, 'stack')),
  rule(String.raw`(?:make|set|resize|scale)${WHAT} (?:to )?(?:be )?${LENGTH} ${HOW}(?: and (?:to )?${LENGTH} ${HOW})?(?: and (?:to )?${LENGTH} ${HOW})?`, ([what, a, b, c, d, e, f, g, h, i]) =>
    sized(what, [[c, a, b], [f, d, e], [i, g, h]])
  ),
  rule(String.raw`(?:make|set|change)(?: the| its)? (height|width|depth|diameter|length)(?: of (.+?))? to ${LENGTH}`, ([side, what, count, unit]) => sized(what, [[side, count, unit]])),
  rule(String.raw`make${WHAT} ${LENGTH} (${Object.keys(COMPARED).join('|')})`, ([what, count, unit, word = '']) => {
    const [side, change] = COMPARED[word] ?? ['height', 1]
    return { do: 'size', target: targetOf(what), sides: [{ side, length: lengthOf(count, unit), change }] }
  }),
  rule('(?:undo|undo (?:that|it)|take (?:that|it) back)', () => ({ do: 'undo' })),
  rule('(?:redo|redo (?:that|it))', () => ({ do: 'redo' })),
  rule('(?:deselect|select nothing|deselect everything|let go)', () => ({ do: 'select', target: null })),
  rule('(?:select|grab|pick) (.+)', ([what]) => ({ do: 'select', target: targetOf(what) })),
  rule(String.raw`(?:move|shift|push|slide|nudge|bring)${WHAT}(?: by)? ${LENGTH} ${DIRECTION}`, ([what, count = '1', unit = 'mm', direction = '']) => move(what, direction, count, unit)),
  rule(String.raw`(?:move|shift|push|slide|nudge|bring)${WHAT} ${DIRECTION}(?: a (?:bit|little))?(?:(?: by)? ${LENGTH})?`, ([what, direction = '', count, unit]) => move(what, direction, count, unit)),
  rule(String.raw`(raise|lift|lower)(?: (.+?))?(?:(?: by)? ${LENGTH})?`, ([verb, what, count, unit]) => move(what, verb === 'lower' ? 'down' : 'up', count, unit)),
  rule(
    String.raw`(?:rotate|turn|spin|tilt)${WHAT}(?: (?:to (?:the|my) )?(left|right|clockwise|counter ?clockwise|anti ?clockwise|upside down|around))?(?:(?: by)? ${NUMBER} degrees?)?(?: (?:to (?:the|my) )?(left|right|clockwise|counter ?clockwise|anti ?clockwise))?(?: (?:around|about|on|along)(?: the)? ([xyz])(?: axis)?)?`,
    ([what, before, count, after, axis = 'y']) => {
      // "Turn left at the light" and "turn off" are about something else.
      if (what && /^(?:on|off|in|out|into)\b/.test(what)) return null
      const way = before ?? after ?? ''
      const usual = way === 'upside down' || way === 'around' ? 180 : 45
      // Seen from above, which is how people say clockwise. To the right brings the front there.
      const sign = way === 'clockwise' || way === 'left' ? -1 : 1
      const onItsHead = way === 'upside down'
      return { do: 'turn', target: targetOf(what), axis: onItsHead ? 'z' : (axis as 'x' | 'y' | 'z'), degrees: sign * (count ? amount(count) : usual) }
    }
  ),
  rule(String.raw`(double|triple|halve)(?: the size of)?${WHAT}(?: in size)?`, ([verb, what]) => ({ do: 'resize', target: targetOf(what), factor: verb === 'double' ? 2 : verb === 'triple' ? 3 : 0.5 })),
  rule(String.raw`make${WHAT} ${NUMBER} times (?:as (?:big|large)|bigger|larger|the size)`, ([what, count = '1']) => resize(what, amount(count))),
  rule(String.raw`make${WHAT} (?:twice (?:as (?:big|large)|the size)|(half) (?:as (?:big|large)|the size))`, ([what, half]) => resize(what, half ? 0.5 : 2)),
  rule(String.raw`(?:make${WHAT} (?:a (?:bit|little|lot) |much |${NUMBER} percent )?(bigger|larger|smaller)|(enlarge|grow|shrink)(?: (.+?))?)(?: by)?(?: ${NUMBER} percent)?`, ([what, before, size, verb, other, after]) => {
    const count = before ?? after
    const share = count ? amount(count) / 100 : 0.25
    return resize(what ?? other, size === 'smaller' || verb === 'shrink' ? 1 - share : 1 + share)
  }),
  rule(String.raw`(?:scale|resize)${WHAT} to ${NUMBER} percent`, ([what, count = '100']) => resize(what, amount(count) / 100)),
  rule(String.raw`(?:scale|resize)${WHAT} by ${NUMBER}`, ([what, count = '1']) => resize(what, amount(count))),
  rule(String.raw`(?:make|paint|colou?r|turn)${WHAT} (?:out of |in )?(${Object.keys(LOOKS).join('|')})`, ([what, look = '']) => {
    return { do: 'paint', target: targetOf(what), look: LOOKS[look] ?? {}, label: look }
  }),
  rule(String.raw`(?:put|place|set|drop|stand)(?: (.+?))? (?:down )?(?:on|onto|to) the (?:floor|ground|grid|table)`, ([what]) => ({ do: 'ground', target: targetOf(what) })),
  rule(String.raw`(?:duplicate|copy|clone)${WHAT}`, ([what]) => ({ do: 'duplicate', target: targetOf(what) })),
  rule(String.raw`(?:delete|remove|erase)${WHAT}`, ([what]) => ({ do: 'remove', target: targetOf(what) })),
  rule('group (it|this|these|them|those|the selection|everything|all)', ([what]) => ({ do: 'group', target: targetOf(what) })),
  rule(String.raw`ungroup${WHAT}`, ([what]) => ({ do: 'ungroup', target: targetOf(what) })),
  rule(String.raw`(?:add|insert|import|load|place|bring in)(?: (?:a|an|the|another|my))? (.+?)(?: (?:to|into|in) the (?:scene|workspace|studio))?`, ([name = '']) => ({ do: 'add', name }))
]

function move(what: string | undefined, direction: string, count?: string, unit = 'mm'): StageCommand | null {
  const way = DIRECTIONS[direction]
  if (!way) return null
  return { do: 'move', target: targetOf(what), direction: way, distance: count ? lengthOf(count, unit) : null }
}

function resize(what: string | undefined, factor: number): StageCommand | null {
  return factor > 0 && factor <= 100 ? { do: 'resize', target: targetOf(what), factor } : null
}

/** Words that carry no meaning of their own between the others. */
const FILLER = /^(?:and|with|in|of|a|an|that is|which is|made (?:of|from|out of)|out of|colou?red|colou?r|finish)$/

/** The words of a description, one part after the other. Null as soon as something isn't understood. */
function readDescription(words: string): Omit<Command<'create'>, 'do'> | null {
  const [body = '', called] = words.split(/ (?:called|named) /)
  let rest = body
  const found: { shape?: ShapeKind | 'lamp'; word?: string; color?: string } = {}
  const look: Look = {}
  const sides: Partial<Record<Side | 'every', number>> = {}
  const take = (pattern: string): (string | undefined)[] | null => {
    const match = new RegExp(`^${pattern}(?= |$)`).exec(rest)
    if (!match) return null
    rest = rest.slice(match[0].length).trim()
    return match.slice(1)
  }
  while (rest) {
    const three = take(String.raw`(\d+(?:\.\d+)?)(?: ?[a-z]+)? by (\d+(?:\.\d+)?)(?: ?[a-z]+)? by ${LENGTH}`)
    if (three) {
      const [width, depth, height, unit] = three
      Object.assign(sides, { width: lengthOf(width, unit), depth: lengthOf(depth, unit), height: lengthOf(height, unit) })
      continue
    }
    const measured = take(`${LENGTH} ${HOW}`)
    if (measured) {
      const [count, unit, how = ''] = measured
      sides[SIDES[how] ?? 'height'] = lengthOf(count, unit)
      continue
    }
    const named = take(String.raw`(?:with )?(?:an? )?(height|width|depth|diameter|radius|length|size) (?:of )?${LENGTH}`)
    if (named) {
      const [side = '', count, unit] = named
      sides[side === 'radius' ? 'across' : (SIDES[side] ?? 'every')] = lengthOf(count, unit) * (side === 'radius' ? 2 : 1)
      continue
    }
    const plain = take(LENGTH)
    if (plain) {
      sides.every = lengthOf(plain[0], plain[1])
      continue
    }
    const filler = /^(?:made (?:of|from|out of)|out of|that is|which is)(?= )/.exec(rest)?.[0]
    const word = filler ?? (/^see through\b/.test(rest) ? 'see through' : (rest.split(' ')[0] ?? ''))
    rest = rest.slice(word.length).trim()
    const kind = SHAPES[word] ?? SHAPES[word.replace(/e?s$/, '')] ?? SHAPES[word.replace(/s$/, '')] ?? (/^(?:lamp|light)s?$/.test(word) ? 'lamp' : undefined)
    if (kind) {
      if (found.shape) return null
      found.shape = kind
      found.word = word
    } else if (LOOKS[word]) {
      if (LOOKS[word].color) found.color = word
      Object.assign(look, LOOKS[word])
    } else if (!FILLER.test(word)) return null
  }
  const { shape } = found
  // A shape has no wireframe from the start, and a lamp no size.
  if (!shape || 'wireframe' in look || (shape === 'lamp' && Object.keys(sides).length > 0)) return null

  const { every, across, long, ...exact } = sides
  const size: { width?: number; height?: number; depth?: number } = exact
  if (across !== undefined || long !== undefined) size.width ??= across ?? long
  if (across !== undefined && shape !== 'sphere') size.depth ??= across
  if (every !== undefined) {
    // "A 50 mm cone" could mean either side, so that is for the AI to ask or decide.
    if (Object.keys(size).length > 0 || !['box', 'sphere', 'gear', 'torus'].includes(shape)) return null
    size.width = every
    if (shape === 'box' || shape === 'sphere') Object.assign(size, { height: every, depth: every })
  }
  const usual = found.color && found.word ? `${found.color} ${found.word}` : ''
  const name = called ?? usual
  return {
    shape,
    size: [size.width ?? null, size.height ?? null, size.depth ?? null],
    place: [null, null, null],
    ...look, ...(name ? { name: name.charAt(0).toUpperCase() + name.slice(1) } : {})
  }
}

const NEW = new RegExp(String.raw`^(create|make|add|build|draw|model|insert|generate|spawn(?: in)?|summon|place|put|give me)(?: me)? (?:(?:an? )?(${LAYOUT}) of )?(?:(an?|another|\d+)(?: more| new)? )?(.+?)(?: (?:to|into|in|on|onto) (?:the|my) (?:scene|workspace|studio|grid|floor))?$`)

function readCreation(plain: string): StageCommand | null {
  const [, verb, layout, many, words = ''] = NEW.exec(plain) ?? []
  // "Make cylinder red" is about one that is there.
  if (!verb || (!many && !layout && !/^(?:create|add|build|insert|generate|spawn(?: in)?|summon)$/.test(verb))) return null
  const object = readDescription(words)
  const count = many && /^\d+$/.test(many) ? Number(many) : 1
  if (!object || count < 1) return null
  return { do: 'create', count, layout: (layout && LAYOUT_NAMES[layout]) || null, object }
}

/**
 * Reads an instruction for the 3D workspace. The whole sentence has to be one, so a question that
 * only mentions moving something still goes to the AI.
 */
export function readStageCommand(text: string): StageCommand | null {
  const plain = tidy(text)
  if (!plain || plain.split(' ').length > 24) return null
  const creation = readCreation(plain)
  if (creation) return creation
  for (const [pattern, build] of RULES) {
    const match = pattern.exec(plain)
    if (match) return build(match.slice(1))
  }
  return null
}
