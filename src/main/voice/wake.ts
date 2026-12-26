/**
 * How the small wake-word model spells "Hey JAY" when different voices say it,
 * in the tokens of `wake-tokens.txt`. It mishears short names a lot, so the list
 * is generous and Whisper has the last word. Measured on seven voices: one
 * spelling catches half of the calls, all of them together nine in ten.
 */
export const WAKE_SPELLINGS = [
  '▁HE Y ▁JA Y',
  '▁HE Y ▁ J',
  '▁HE Y ▁G',
  '▁HE Y ▁JE',
  '▁HE ▁G',
  '▁HA Y ▁ J',
  '▁HA J I',
  '▁PA Y ▁ J',
  '▁PA Y ▁G',
  '▁PA ID ▁ J',
  '▁P AGE',
  '▁P ▁G',
  '▁K E Y ▁G',
  '▁K E Y ▁ J',
  '▁A ▁JA Y',
  '▁A ▁ J',
  '▁A ▁G'
]

/** Teaches Whisper the spelling, so it writes "Hey JAY" and not "Hey Jet". */
export const WAKE_PROMPT = 'Hey JAY, how are you?'

const CALL =
  /(?:^|[\s"“(.,!?…-])(?:(?:he+y?|hay|hei|hej|hi|okay|ok)[\s,.!-]*(?:jay+e?|ja[ei]|j|g|gee|ji)|a[\s.]?j(?:ay)?)\b[\s,.!?…"”-]*/iu

/** Splits "Hey JAY, what time is it?" into the call and the question. */
export function splitCall(text: string): { called: boolean; rest: string } {
  const match = CALL.exec(text)
  if (!match) return { called: false, rest: text.trim() }
  return { called: true, rest: text.slice(match.index + match[0].length).trim() }
}
