import type { SkillCard } from './skills'

/**
 * Plain rules that notice when a message may need a skill. They only decide whether a model has a look
 * at it, so they cost nothing for ordinary messages and may be wrong in both directions.
 */

const strip = (message: string): string =>
  message.trim().replace(/^(?:hey |ok |okay )?jay[,!.]?\s+/i, '').replace(/^(?:please|can you|could you|would you|will you|i want you to|i need you to|i’d like you to|i'd like you to)\s+/i, '').replace(/^please\s+/i, '')

/** "Teach yourself to…", "make a skill that…". Nothing to guess here. */
export function asksForSkill(message: string): string | null {
  const text = strip(message)
  const learned = /^(?:learn(?: how)?|teach yourself(?: how)?|figure out how) to\s+(.{4,})$/is.exec(text)?.[1]
  if (learned) return learned.trim()
  const made = /^(?:make|create|build|invent|write|develop|add|give yourself)\s+(?:me\s+|yourself\s+)?(?:an?\s+|the\s+)?(?:new\s+)?(?:jay\s+)?skill\s+(?:that|which|to|for|called)\s+(.{4,})$/is.exec(text)?.[1]
  return made ? made.trim() : null
}

const LIVE = /\b(?:weather|forecast|temperature (?:in|outside)|exchange rates?|currency|stock price|share price|bitcoin|crypto price|news|headlines|sunrise|sunset|air quality|public holidays?|time in [A-Z])/i
const THING = '(?:qr[ -]?codes?|bar ?codes?|passwords?|passphrases?|charts?|graphs?|histograms?|diagrams?|mind maps?|flow ?charts?|pdfs?|csv|json|yaml|xml|svgs?|ics|calendar (?:file|entry|event)|spreadsheets?|invoices?|word clouds?|checksums?|hash(?:es)?|md5|sha-?256|uuids?|base64|morse(?: code)?|roman numerals?|colou?r palettes?|ascii art|mazes?|sudokus?|crosswords?|timetables?|subtitles?|loan|mortgage|metronome|melod(?:y|ies))'
const MAKES = new RegExp(`\\b(?:make|create|generate|draw|plot|export|save|convert|turn|encode|decode|calculate|compute|compare|merge|split|sort|extract|validate|check|parse|format|clean up|give me|get me|show me|i need|build)\\b.*\\b${THING}\\b`, 'is')
const CHANGES = new RegExp(`\\b(?:convert|turn|translate|change|encode|decode|transform)\\b.*\\b(?:to|into|as|from)\\b.*\\b(?:${THING}|celsius|fahrenheit|kelvin|miles|mph|kilomet(?:er|re)s|km|km\\/h|kg|lbs?|inch(?:es)?|cm|feet|pounds|kilos?|kilograms?|ounces|gallons|lit(?:er|re)s|binary|hexadecimal|hex|euros?|dollars|usd|eur|gbp|yen)\\b`, 'is')
const TRACKS = /\b(?:keep track of|track my|log my|count my|monitor|watch the price|notify me when|alert me when)\b/i
const ASKS_WHY = /^(?:how|why|what(?:’|'| i)s an?|what does|explain|tell me (?:about|why|how)|should|which|who|describe)\b/i
const CODE = /```|\b(?:python|javascript|typescript|java|rust|c\+\+|function|script|(?<!(?:qr|bar|morse)[ -]?)code (?:for|that|to)|regex|sql|html|css|react)\b/i

/** Whether the message could ask for something JAY has no way to do. */
export function mayBeGap(message: string): boolean {
  const text = strip(message)
  if (text.length > 1000 || ASKS_WHY.test(text) || CODE.test(text)) return false
  return asksForSkill(message) !== null || LIVE.test(text) || MAKES.test(text) || CHANGES.test(text) || TRACKS.test(text)
}

const COMMON = new Set(['about', 'after', 'again', 'also', 'and', 'any', 'are', 'can', 'could', 'does', 'for', 'from', 'get', 'give', 'has', 'have', 'how', 'into', 'its', 'like', 'make', 'many', 'much', 'need', 'please', 'show', 'some', 'tell', 'that', 'the', 'their', 'them', 'then', 'there', 'this', 'use', 'user', 'want', 'was', 'what', 'when', 'which', 'will', 'with', 'would', 'you', 'your', 'text', 'create', 'new', 'one', 'out', 'number', 'value', 'result', 'given'])
const stem = (word: string): string => word.replace(/(?:ies|ied)$/, 'y').replace(/(?:ing|ed|es|s|e)$/, '')
const wordsOf = (text: string): Set<string> => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((word) => !COMMON.has(word)).map(stem).filter((word) => word.length > 1))

/** How much of a skill's own words is in the message. */
export function fitOf(message: string, card: Pick<SkillCard, 'title' | 'command' | 'examples' | 'about'>): number {
  const said = wordsOf(message)
  const count = (words: Set<string>): number => [...words].filter((word) => said.has(word)).length
  const title = count(wordsOf(`${card.title} ${card.command.replaceAll('-', ' ')}`))
  const examples = Math.max(0, ...card.examples.map((example) => { const words = wordsOf(example); return words.size === 0 ? 0 : count(words) / words.size }))
  return title + examples * 2 + (count(wordsOf(card.about)) > 1 ? 0.5 : 0)
}
/** Whether a model should see if one of the skills fits. */
export const mayFit = (message: string, cards: Pick<SkillCard, 'title' | 'command' | 'examples' | 'about'>[]): boolean =>
  message.length <= 4000 && cards.some((card) => fitOf(message, card) >= 1)

/** A reply in which the model itself says that it can't do something. */
export const admitsGap = (reply: string): boolean =>
  reply.length < 1500 &&
  /\bI(?: am|’m|'m)? (?:can(?:’|')?t|cannot|can not|don(?:’|')?t have (?:access|the ability|a way|any way)|do not have (?:access|the ability|a way)|not able|unable) (?:to )?(?:access|to|generate|create|make|browse|check|look up|retrieve|fetch|produce|draw|export|save|send|show|provide|display|download|open|real[- ]time|live|current|the internet)\b/i.test(reply)
