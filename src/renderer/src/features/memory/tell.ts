import type { LibraryReply } from '@shared/library'

export interface Notice {
  text: string
  good: boolean
}
/** Runs something and says how it went. Nothing when the user cancelled it. */
export async function tell<T>(work: Promise<LibraryReply<T>>, done: string): Promise<Notice | null> {
  try {
    const reply = await work
    if (!reply.ok) return { text: reply.message, good: false }
    return reply.value === false ? null : { text: done, good: true }
  } catch (error) {
    console.error('The library could not do this', error)
    return { text: 'That didn’t work. Your data is as it was.', good: false }
  }
}
