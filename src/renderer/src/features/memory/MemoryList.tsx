import { useState } from 'react'
import { LIBRARY_LIMITS } from '@shared/library'
import { MEMORY_TOPICS, type MemoryEntry, type MemoryTopic } from '@shared/types'
import { Button, ConfirmButton } from '@/components/Button'
import { NameField } from '@/components/NameField'
import { Switch } from '@/components/Switch'
import { formatWhen } from '@/lib/time'
import { useMemory } from '@/stores/memory'
import { useSystem } from '@/stores/system'

const TOPICS: Record<MemoryTopic, string> = { preference: 'Preferences', about: 'About you', work: 'What you’re working on', other: 'Other' }
const QUIET = 'shrink-0 rounded-lg px-2.5 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink'

function Entry({ memory }: { memory: MemoryEntry }): React.JSX.Element {
  const { change, remove } = useMemory.getState()
  const [editing, setEditing] = useState(false)
  const { id, text, topic, paused, createdAt } = memory
  if (editing) {
    return (
      <li className="flex items-center gap-2 py-2">
        <NameField autoFocus label="Memory" value={text} maxLength={LIBRARY_LIMITS.memory} onSave={(next) => change(id, { text: next })} onDone={() => setEditing(false)} />
      </li>
    )
  }
  return (
    <li className="flex animate-enter flex-wrap items-center gap-x-1 py-2.5">
      <p className={`min-w-0 flex-1 basis-60 pr-3 wrap-anywhere select-text ${paused ? 'text-mute' : ''}`}>
        {text} <span className="text-sm whitespace-nowrap text-mute">{paused ? 'Paused' : formatWhen(createdAt)}</span>
      </p>
      <select aria-label={`Topic of ${text}`} value={topic} onChange={(event) => change(id, { topic: event.target.value as MemoryTopic })} className="field w-auto! py-1! text-sm">
        {MEMORY_TOPICS.map((entry) => (
          <option key={entry} value={entry}>
            {TOPICS[entry]}
          </option>
        ))}
      </select>
      <button type="button" aria-label={`Edit ${text}`} onClick={() => setEditing(true)} className={QUIET}>
        Edit
      </button>
      <button type="button" aria-label={`${paused ? 'Use' : 'Pause'} ${text}`} title={paused ? 'Give it to models again' : 'Keep it, but don’t give it to models'} onClick={() => change(id, { paused: !paused })} className={QUIET}>
        {paused ? 'Use' : 'Pause'}
      </button>
      <ConfirmButton label="Forget" target={text} onConfirm={() => remove(id)} />
    </li>
  )
}

/** What JAY knows about the user. Everything here was written or approved by them. */
export function MemoryList(): React.JSX.Element {
  const { memories, add } = useMemory()
  const { recall, suggestMemories, shareMemories } = useSystem((state) => state.settings)
  const update = useSystem((state) => state.updateSettings)
  const [draft, setDraft] = useState('')
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          add(draft)
          setDraft('')
        }}
        className="mb-6 flex gap-2"
      >
        <input
          aria-label="New memory"
          placeholder="I’m learning Rust and like short examples"
          maxLength={LIBRARY_LIMITS.memory}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="field bg-hull!"
        />
        <Button primary type="submit" disabled={!draft.trim()}>
          Remember
        </Button>
      </form>
      {memories.length === 0 && <p className="mb-8 text-mute">Nothing yet. Write something above, or tell JAY “Remember that I use metric units”.</p>}
      {MEMORY_TOPICS.map((topic) => {
        const entries = memories.filter((entry) => entry.topic === topic)
        return (
          entries.length > 0 && (
            <section key={topic} aria-label={TOPICS[topic]} className="mb-6">
              <h3 className="mb-1 font-medium">{TOPICS[topic]}</h3>
              <ul className="divide-y divide-line border-y border-line">
                {entries.map((memory) => (
                  <Entry key={memory.id} memory={memory} />
                ))}
              </ul>
            </section>
          )
        )
      })}
      <div className="max-w-prose space-y-4 border-t border-line pt-6">
        <Switch
          label="Offer to remember what I mention"
          hint="When you write something like “I prefer metric units”, JAY asks whether to keep it. Nothing is kept without your yes."
          checked={suggestMemories}
          onChange={(next) => void update({ suggestMemories: next })}
        />
        <Switch
          label="Look back at earlier conversations and projects"
          hint="Local models get pieces that fit your question, and you see which ones. Cloud models never do."
          checked={recall}
          onChange={(next) => void update({ recall: next })}
        />
        <p className="text-sm text-mute">
          {shareMemories ? 'Memories also go to your connected cloud services. You can change that under Connections.' : 'Memories only go to local models. You can share them with cloud services under Connections.'}{' '}
          Forget removes a memory at once, also from backups. A conversation where you said it stays until you delete that too.
        </p>
      </div>
    </>
  )
}
