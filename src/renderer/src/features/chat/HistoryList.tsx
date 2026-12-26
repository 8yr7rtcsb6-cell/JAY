import { useState } from 'react'
import { ConfirmButton } from '@/components/Button'
import { NameField } from '@/components/NameField'
import { formatWhen } from '@/lib/time'
import { useChat } from '@/stores/chat'

export function HistoryList({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  const conversations = useChat((state) => state.conversations)
  const conversationId = useChat((state) => state.conversationId)
  const { open, remove, rename } = useChat.getState()
  const [naming, setNaming] = useState<string | null>(null)

  if (conversations.length === 0) {
    return (
      <p className="animate-enter py-4 text-mute">
        No conversations yet. They’re saved here as you chat, on this computer only.
      </p>
    )
  }
  return (
    <ul className="animate-enter divide-y divide-line border-y border-line">
      {conversations.map(({ id, title, updatedAt }) => (
        <li key={id} className="flex items-center gap-2">
          {naming === id ? (
            <NameField
              autoFocus
              label="Name of the conversation"
              value={title}
              onSave={(name) => rename(id, name)}
              onDone={() => setNaming(null)}
              className="my-1 min-w-0 flex-1 py-1.5!"
            />
          ) : (
          <button
            type="button"
            aria-current={id === conversationId || undefined}
            onClick={() => {
              open(id)
              onOpen()
            }}
            className="flex min-w-0 flex-1 items-baseline gap-4 py-2.5 text-left transition-colors hover:text-cyan aria-[current]:text-cyan"
          >
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <span className="shrink-0 text-sm text-mute">{formatWhen(updatedAt)}</span>
          </button>
          )}
          {naming !== id && (
            <button type="button" aria-label={`Rename ${title}`} onClick={() => setNaming(id)} className="shrink-0 rounded-lg px-2 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink">
              Rename
            </button>
          )}
          <ConfirmButton label="Delete" target={title} onConfirm={() => remove(id)} />
        </li>
      ))}
    </ul>
  )
}
