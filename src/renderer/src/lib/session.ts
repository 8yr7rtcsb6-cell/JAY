import { LIBRARY_LIMITS, type SessionMark } from '@shared/library'
import { SECTIONS } from '@/app/sections'
import { useCad } from '@/stores/cad'
import { useChat } from '@/stores/chat'
import { useProjects } from '@/stores/projects'
import { useUi } from '@/stores/ui'

const DELAY_MS = 500

/** Remembers what is open, to find the way back after a crash. */
export function watchSession(): () => void {
  let timer = 0
  let last = ''
  const save = (): void => {
    timer = 0
    const { conversationId, draft } = useChat.getState()
    const mark: SessionMark = {
      section: useUi.getState().section,
      conversation: conversationId,
      project: useProjects.getState().currentId,
      design: useCad.getState().currentId,
      draft: draft.slice(0, LIBRARY_LIMITS.draft)
    }
    const text = JSON.stringify(mark)
    if (text === last) return
    last = text
    window.jay.library.setSession(mark).catch((error: unknown) => console.error('Could not save what is open', error))
  }
  const later = (): void => {
    // Not put off by further changes: while a reply comes in, there is one every few milliseconds.
    if (!timer) timer = window.setTimeout(save, DELAY_MS)
  }
  save()
  const off = [useUi.subscribe(later), useChat.subscribe(later), useProjects.subscribe(later), useCad.subscribe(later)]
  return () => {
    clearTimeout(timer)
    off.forEach((stop) => stop())
  }
}

export function resumeSession({ section, conversation, project, design, draft }: SessionMark): void {
  useChat.getState().open(conversation)
  useChat.getState().setDraft(draft)
  if (project !== useProjects.getState().currentId) useProjects.getState().open(project)
  if (design) useCad.getState().open(design)
  const known = SECTIONS.find(({ id }) => id === section)
  if (known) useUi.getState().go(known.id)
}
