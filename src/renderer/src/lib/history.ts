import type { ChatTurn, Message } from '@shared/types'

/**
 * What the model gets to see. Slash commands and failed exchanges are left out,
 * together with the user message that caused them.
 */
export function toTurns(messages: Message[], picturesOf: (ids: string[]) => string[] = () => []): ChatTurn[] {
  // Only the latest pictures go along. Models lose the thread with many, and each one is large.
  const latest = messages.findLast(({ pictures }) => pictures?.length)
  const read = messages.findLast(({ documents }) => documents?.length)
  const turns: ChatTurn[] = []
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user') {
      const reply = messages[index + 1]
      if (reply && !isModelReply(reply)) continue
    } else if (!isModelReply(message)) continue
    const images = message === latest ? picturesOf(message.pictures ?? []) : []
    turns.push({ role: message.role, content: message.content, ...(images.length > 0 ? { images } : {}), ...(message === read && message.documents ? { documents: message.documents } : {}) })
  }
  return turns
}

/** The latest part of the conversation as plain text, for the council. Whole messages, newest kept. */
export function toContext(turns: ChatTurn[], limit: number): string {
  let context = ''
  for (const { role, content } of turns.toReversed()) {
    const line = `${role === 'user' ? 'User' : 'JAY'}: ${content}`
    const next = context ? `${line}\n\n${context}` : line
    if (next.length > limit) return context || next.slice(0, limit)
    context = next
  }
  return context
}

const isModelReply = (message: Message): boolean =>
  message.role === 'assistant' &&
  (message.source === 'model' || message.source === 'council') &&
  !message.error &&
  message.content !== ''
