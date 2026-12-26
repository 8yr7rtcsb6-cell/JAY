import { memo } from 'react'
import { Reply } from '@/components/Reply'
import { repliesIn } from '@shared/council'
import type { Message, Recalled, Suggestion } from '@shared/types'
import { Button } from '@/components/Button'
import { openItem } from '@/lib/openItem'
import { useChat } from '@/stores/chat'
import { pictureUrl } from '@/lib/camera'
import { useCouncil } from '@/stores/council'
import { usePictures } from '@/stores/pictures'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { Icon } from '@/components/Icon'
import { TaskCard } from '@/features/computer/TaskCard'
import { GapHint, SkillCard } from '@/features/skills/ChatCards'
import { admitsGap } from '@shared/skillWords'
import type { DocumentInfo } from '@shared/computer'
import { SetupGuide } from './SetupGuide'

const LINK = 'underline-offset-3 transition-colors hover:text-cyan hover:underline'

function openCouncil(id: string): void {
  useCouncil.getState().open(id)
  useUi.getState().go('council')
}

function CouncilProgress({ id }: { id: string }): React.JSX.Element {
  const session = useCouncil(({ current }) => (current?.id === id ? current : null))
  const done = Object.values(session?.steps ?? {}).filter((step) => step.status !== 'running').length
  return (
    <p className="text-mute">
      <span className="animate-pulse">The council is working on it</span>
      {session && `, ${done} of ${repliesIn(session.members.length)} replies in.`}{' '}
      <button type="button" onClick={() => openCouncil(id)} className="text-cyan underline-offset-3 hover:underline">
        Follow along
      </button>
    </p>
  )
}

/** Only while the reply's change is the latest one, so it never takes back something else. */
function UndoLink({ id }: { id: string }): React.JSX.Element | null {
  const isLatest = useStudio(({ builtBy }) => builtBy === id)
  if (!isLatest) return null
  return (
    <button type="button" onClick={() => useStudio.getState().undo()} className={LINK}>
      Undo
    </button>
  )
}

/** What JAY could remember. It stays a question until somebody answers it. */
function SuggestionBar({ id, suggestion }: { id: string; suggestion: Suggestion }): React.JSX.Element | null {
  const { decide } = useChat.getState()
  if (suggestion.state === 'declined') return null
  if (suggestion.state === 'kept') {
    return (
      <p className="mt-2 text-sm text-mute">
        Remembered.{' '}
        <button type="button" onClick={() => useUi.getState().go('memory')} className={LINK}>
          Open Memory
        </button>
      </p>
    )
  }
  return (
    <div role="group" aria-label="Remember this?" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-hull px-3.5 py-2.5">
      <p className="min-w-0 flex-1 basis-48 text-sm wrap-anywhere">
        <span className="text-mute">Remember this?</span> {suggestion.text}
      </p>
      <Button primary className="py-1.5! text-sm" onClick={() => decide(id, true)}>
        Remember
      </Button>
      <Button className="py-1.5! text-sm" onClick={() => decide(id, false)}>
        No
      </Button>
    </div>
  )
}

/** Shows what a local model was reminded of, so it is never a riddle where something came from. */
function RecalledLinks({ items }: { items: Recalled[] }): React.JSX.Element {
  return (
    <span className="flex min-w-0 flex-wrap gap-x-2">
      Looked back at
      {items.map((item) => (
        <button key={`${item.kind} ${item.id}`} type="button" onClick={() => openItem(item)} className={`max-w-48 truncate text-ink/80 ${LINK}`}>
          {item.title}
        </button>
      ))}
    </span>
  )
}

/** Gone once the council was deleted. */
function CouncilLink({ id }: { id: string }): React.JSX.Element | null {
  const saved = useCouncil(({ councils }) => councils.some((entry) => entry.id === id))
  if (!saved) return null
  return (
    <button type="button" onClick={() => openCouncil(id)} className={LINK}>
      See how they got there
    </button>
  )
}

/** Pictures live in memory only, so after a restart there is just a note that they were there. */
function SentPictures({ ids }: { ids: string[] }): React.JSX.Element {
  const pictures = usePictures((state) => state.pictures)
  const known = pictures.filter(({ id }) => ids.includes(id))
  if (known.length === 0) {
    return <p className="mb-1 text-sm text-mute">{ids.length === 1 ? 'A picture' : `${ids.length} pictures`}, not saved</p>
  }
  return (
    <ul className="mb-2 flex flex-wrap gap-2">
      {known.map((picture) => (
        <li key={picture.id}>
          <button
            type="button"
            title="Use this picture again"
            aria-label="Use this picture again"
            onClick={() => usePictures.getState().reuse([picture.id])}
            className="block transition active:scale-97"
          >
            <img src={pictureUrl(picture)} alt="" className="max-h-40 rounded-lg" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function SentDocuments({ documents }: { documents: DocumentInfo[] }): React.JSX.Element {
  return (
    <ul className="mb-2 flex flex-wrap gap-2">
      {documents.map((document) => (
        <li key={document.ref}>
          <button
            type="button"
            title="Use this document again"
            onClick={() => usePictures.getState().addDocuments([document])}
            className="flex items-center gap-2 rounded-lg border border-line py-1 pr-3 pl-2 text-left text-sm transition hover:border-cyan active:scale-97"
          >
            <Icon name="document" />
            {document.name}
          </button>
        </li>
      ))}
    </ul>
  )
}

interface Props {
  message: Message
  active: boolean
  /** The latest message offers another try. */
  last: boolean
}

export const MessageItem = memo(function MessageItem({
  message,
  active,
  last
}: Props): React.JSX.Element {
  if (message.role === 'user') {
    return (
      <li className="ml-auto animate-enter max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
        <span className="sr-only">You: </span>
        {message.pictures && <SentPictures ids={message.pictures} />}
        {message.documents && <SentDocuments documents={message.documents} />}
        {message.content}
      </li>
    )
  }

  const { error } = message
  const needsSetup = error?.code === 'offline' || error?.code === 'no-model'
  return (
    <li className="animate-enter">
      <span className="sr-only">JAY: </span>
      {message.content && <Reply>{message.content}</Reply>}
      {!active && <TaskCard id={message.id} />}
      {!active && <SkillCard id={message.id} />}
      {active && !message.content && message.source === 'council' && <CouncilProgress id={message.id} />}
      {active && !message.content && message.source !== 'council' && <p className="animate-pulse text-mute">Thinking…</p>}
      {!active && !message.content && !error && <p className="text-mute">Stopped.</p>}
      {error && needsSetup && <SetupGuide code={error.code} />}
      {error && !needsSetup && (
        <p role="alert" className="text-amber select-text">
          {error.message}{' '}
          {(error.code === 'connection' || error.code === 'limit' || error.code === 'council') && (
            <button
              type="button"
              onClick={() => useUi.getState().go(error.code === 'council' ? 'council' : 'connections')}
              className="underline underline-offset-3 transition-colors hover:text-ink"
            >
              {error.code === 'council' ? 'Open JAY Council' : 'Open Connections'}
            </button>
          )}
        </p>
      )}
      {!active && message.source !== 'skill' && (
        <p className="mt-2 flex min-h-6 flex-wrap items-center gap-x-4 text-sm text-mute">
          <span>
            {message.label}
            {message.note && `. ${message.note}.`}
          </span>
          {message.recalled && <RecalledLinks items={message.recalled} />}
          {message.source === 'council' && <CouncilLink id={message.id} />}
          {message.built && <UndoLink id={message.id} />}
          {last && !message.built && (
            <button
              type="button"
              onClick={() => useChat.getState().retry()}
              className={LINK}
            >
              Try again
            </button>
          )}
        </p>
      )}
      {!active && last && message.source === 'model' && admitsGap(message.content) && <GapHint id={message.id} />}
      {!active && message.suggestion && <SuggestionBar id={message.id} suggestion={message.suggestion} />}
    </li>
  )
})
