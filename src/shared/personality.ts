/** What the user may change about how JAY talks. What JAY may do is never part of it. */
export const MANNERS = [
  { id: 'jay', name: 'JAY as usual', about: 'Calm, professional, to the point' },
  { id: 'warm', name: 'Warm', about: 'More like a friend who knows a lot' },
  { id: 'direct', name: 'Direct', about: 'Just the answer, no softening' },
  { id: 'teacher', name: 'Teacher', about: 'Explains the why, step by step' }
] as const
export type Manner = (typeof MANNERS)[number]['id']

export const HUMOURS = [
  { id: 'none', name: 'None' },
  { id: 'some', name: 'Now and then' },
  { id: 'more', name: 'More often' }
] as const
export type Humour = (typeof HUMOURS)[number]['id']

export const LENGTHS = [
  { id: 'short', name: 'Short' },
  { id: 'fitting', name: 'As the question needs' },
  { id: 'detailed', name: 'Detailed' }
] as const
export type ReplyLength = (typeof LENGTHS)[number]['id']

export interface Personality {
  manner: Manner
  humour: Humour
  length: ReplyLength
  /** What JAY calls the user. Empty for nothing. */
  callMe: string
  /** The user's own words, added to JAY's instructions. */
  wishes: string
}

export const PERSONALITY_LIMITS = { callMe: 40, wishes: 800 }
