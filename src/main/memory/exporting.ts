import type { CouncilSession } from '@shared/council'
import { KIND_NAMES, type ExportWhat } from '@shared/library'
import { findRole } from '@shared/council'
import type { Conversation, MemoryEntry } from '@shared/types'
import type { LibraryStore } from './store'

export interface ExportFile {
  name: string
  extension: 'json' | 'md'
  text: string
}

const stamp = (at: number): string => new Date(at).toISOString().slice(0, 10)
const day = (at: number): string => new Date(at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })

const talk = ({ title, updatedAt, messages }: Conversation): string =>
  [`# ${title}`, `*${day(updatedAt)}*`, ...messages.filter(({ content }) => content).map(({ role, content, label }) => `**${role === 'user' ? 'You' : `JAY${label ? ` (${label})` : ''}`}:**\n\n${content}`)].join('\n\n')
const council = ({ question, createdAt, members, steps }: CouncilSession): string => {
  const said = members.flatMap(({ role, model }) => {
    const answer = steps[`answer:${role}`]?.content
    return answer ? [`## ${findRole(role)?.name ?? role} (${model})\n\n${answer}`] : []
  })
  return [`# ${question}`, `*${day(createdAt)}*`, ...(steps.final?.content ? [`## Answer\n\n${steps.final.content}`] : []), ...said].join('\n\n')
}
const list = (memories: MemoryEntry[]): string =>
  `# What JAY remembers\n\n${memories.map(({ text, createdAt, paused }) => `- ${text} *(${day(createdAt)}${paused ? ', paused' : ''})*`).join('\n')}\n`

/** Text where people want to read it, JSON where they want everything. */
export function exportFrom(store: LibraryStore, what: ExportWhat, now: Date): ExportFile {
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
  const today = stamp(now.getTime())
  if (typeof what === 'object') {
    const item = store.one(what)
    if (what.kind === 'conversations' && 'messages' in item) return { name: item.title, extension: 'md', text: `${talk(item)}\n` }
    if (what.kind === 'councils' && 'question' in item) return { name: item.question.slice(0, 60), extension: 'md', text: `${council(item)}\n` }
    return { name: 'name' in item ? item.name : 'JAY', extension: 'json', text: json(item) }
  }
  const all = store.all()
  if (what === 'all') return { name: `JAY ${today}`, extension: 'json', text: json({ app: 'JAY', exportedAt: now.toISOString(), ...all }) }
  const name = `JAY ${KIND_NAMES[what].many} ${today}`
  if (what === 'memories') return { name, extension: 'md', text: list(all.memories) }
  if (what === 'conversations') return { name, extension: 'md', text: `${all.conversations.map(talk).join('\n\n---\n\n')}\n` }
  if (what === 'councils') return { name, extension: 'md', text: `${all.councils.map(council).join('\n\n---\n\n')}\n` }
  return { name, extension: 'json', text: json(all[what]) }
}
