import { createHash } from 'node:crypto'
import type { CadDesign } from '@shared/cad'
import type { CouncilSession } from '@shared/council'
import { LIBRARY_LIMITS } from '@shared/library'
import type { Project } from '@shared/scene'
import type { CollectionName, Conversation, Library, MemoryEntry } from '@shared/types'

/** What the database knows about an item besides its content. */
export interface Facts {
  title: string
  /** Everything worth finding it by. */
  body: string
  at: number
  /** Ids of 3D models and STEP files it needs. */
  refs: string
  /** Objects or parts. */
  count: number
}

const short = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 200)
const lines = (list: string[]): string => [...new Set(list)].join('\n')

const FACTS: { [Name in CollectionName]: (item: Library[Name][number]) => Facts } = {
  memories: ({ text, createdAt }: MemoryEntry) => ({ title: short(text), body: '', at: createdAt, refs: '', count: 0 }),
  conversations: ({ title, updatedAt, messages }: Conversation) => ({
    title: short(title),
    body: messages.flatMap(({ role, content }) => (content ? [`${role === 'user' ? 'You' : 'JAY'}: ${content}`] : [])).join('\n'),
    at: updatedAt,
    refs: '',
    count: messages.length
  }),
  projects: ({ name, about, updatedAt, objects }: Project) => ({
    title: short(name),
    body: `${about ? `${about}\n` : ''}${lines(objects.map((object) => object.name))}`,
    at: updatedAt,
    refs: lines(objects.flatMap(({ source }) => (source ? [source.asset] : []))),
    count: objects.length
  }),
  designs: ({ name, updatedAt, parts }: CadDesign) => ({
    title: short(name),
    body: lines(parts.map((part) => part.name)),
    at: updatedAt,
    refs: lines(parts.flatMap(({ features }) => features.flatMap((feature) => (feature.do === 'body' ? [feature.source] : [])))),
    count: parts.length
  }),
  councils: ({ question, createdAt, steps }: CouncilSession) => ({
    title: short(question),
    body: steps.final?.content ?? '',
    at: createdAt,
    refs: '',
    count: 0
  })
}

export const factsOf = <Name extends CollectionName>(kind: Name, item: Library[Name][number]): Facts => FACTS[kind](item)

/** The same for the same work, whenever it was saved. */
export function printOf(item: object): string {
  return createHash('sha256').update(JSON.stringify({ ...item, updatedAt: 0 })).digest('hex')
}

/** Checked by content, because it comes from the window. */
export function isPicture(bytes: unknown): bytes is Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16 || bytes.length > LIBRARY_LIMITS.picture) return false
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, 12).toString('latin1')
  return text.startsWith('RIFF') && text.endsWith('WEBP')
}
export const pictureUrl = (bytes: Uint8Array): string => `data:image/webp;base64,${Buffer.from(bytes).toString('base64')}`
