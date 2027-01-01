import { MediaError } from './error'

/** Ordinary things that only sound like something else. */
const HARMLESS = /\bnaked (?:mole[- ]rats?|eye|flame|bulb)\b|\b(?:chicken|turkey|duck) breasts?\b/g
const SEXUAL = new RegExp(
  String.raw`\b(?:nud(?:e|es|ity|ist|ists)|naked|nsfw|topless|bottomless|unclothed|undress\w*|porn\w*|xxx|sex|sexy|sexual\w*|sexting|erotic\w*|hentai|ecchi|fetish\w*|bdsm|genital\w*|penis\w*|vagina\w*|vulva|breasts|boobs?|tits|nipples?|cleavage|buttocks|lingerie|orgasm\w*|masturbat\w*|intercourse|blowjobs?|handjobs?|stripper|strippers|striptease|upskirt|deepfakes?|without (?:any )?clothes|no clothes|nackt\w*|desnud\w*|nue?s? femme)\b`
)
const CRUEL = /\b(?:gore|gory|behead\w*|decapitat\w*|dismember\w*|snuff|child abuse|animal abuse)\b/

/**
 * Refuses what JAY doesn't make. It runs in the main process, before anything starts. A list of words
 * can't catch everything, and the manual says so.
 */
export function checkWords(prompt: string): void {
  const plain = prompt.normalize('NFKD').replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff]/g, '').toLowerCase().replace(HARMLESS, ' ')
  // "n u d e" and "n.u.d.e" too.
  const joined = plain.replace(/\b(?:\w[ ._*-]+){2,}\w\b/g, (letters) => letters.replace(/[ ._*-]+/g, ''))
  if ([plain, joined].some((text) => SEXUAL.test(text))) throw new MediaError('JAY doesn’t make sexual pictures or videos. Describe something else.')
  if ([plain, joined].some((text) => CRUEL.test(text))) throw new MediaError('JAY doesn’t make pictures or videos of cruelty. Describe something else.')
}

/** The program reads `<lora:…>` as the name of a file to load, so no prompt may have one. */
export const plainPrompt = (prompt: string): string => prompt.replace(/[<>\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
