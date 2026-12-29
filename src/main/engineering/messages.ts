import { WorkError } from './launch'

export const TOO_DETAILED = 'This model has too much detail for JAY to show.'

/** What each refusal of a worker means. A worker sends only the code. */
const MESSAGES: Record<string, string> = {
  empty: 'There is nothing to show yet. Add a feature or show a part.',
  'nothing-there': 'There is no body yet for this feature to work on. Start with one that adds material.',
  'nothing-left': 'Nothing would be left of the part.',
  misses: 'This cut doesn’t touch the part.',
  'hole-misses': 'A hole is next to the part. Check its place and the side it starts from.',
  'head-too-small': 'The head has to be wider than the hole.',
  'profile-crosses': 'This outline crosses itself or has no area.',
  'slot-too-short': 'A slot has to be longer than it is wide.',
  'corner-too-large': 'The corner radius is too large for this outline.',
  'crosses-axis': 'The outline crosses the axis it turns around. Move it to one side.',
  'edge-gone': 'One of the picked edges isn’t there any more. Pick the edges again.',
  'no-edges': 'There is no edge like that on the part.',
  'size-too-large': 'This doesn’t fit on these edges. Try a smaller size or fewer edges.',
  'part-gone': 'The other part of this feature is gone or has no body yet.',
  circle: 'These parts are made from each other in a circle.',
  invalid: 'This would make a body that isn’t valid. Try slightly different sizes.',
  damaged: 'This body can’t be read any more. Import the STEP file again.',
  'section-misses': 'The section doesn’t go through the model.',
  'pick-gone': 'The model has changed. Pick again.',
  'too-detailed': TOO_DETAILED,
  'too-many-parts': 'This file has more than 500 parts, which is more than JAY can take.',
  'no-solids': 'There is no solid body in this file, only surfaces or lines.',
  'too-many-copies': 'This would make more than 200 copies. Use fewer.',
  'no-side': 'There is no flat face on that side to open. Pick another side, or none.',
  'walls-too-thick': 'The walls don’t fit into this part. Try thinner ones, or hollow it out before rounding its edges.',
  'edge-shape': 'JAY can round and bevel straight and circular edges only. Leave the others out.',
  'corner-too-hard': 'The edges that meet at one of these corners don’t fit together. Try a smaller size, or do them in two steps.',
  'damaged-step': 'This STEP file is damaged, so it can’t be read. Copy or download it again.',
  'unread-solids': 'JAY can’t follow the shapes in this STEP file. Saving it again from the program it came from may help.',
  'too-slow': 'This took longer than two minutes, so JAY stopped it. Try something simpler.',
  'needs-two': 'This needs at least two models.'
}

/** Turns a refusal into words. Nothing a worker wrote itself is ever shown. */
export const refused = (code: unknown, part: unknown, step: unknown): WorkError =>
  new WorkError(
    (typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : undefined) ?? 'This step didn’t work. Try slightly different sizes.',
    { ...(typeof part === 'string' ? { part } : {}), ...(typeof step === 'number' ? { step } : {}) }
  )
