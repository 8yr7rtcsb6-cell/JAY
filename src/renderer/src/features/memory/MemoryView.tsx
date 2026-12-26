import { useCallback, useEffect, useState } from 'react'
import type { LibraryOverview } from '@shared/library'
import { Page } from '@/components/Page'
import { flushPersist } from '@/lib/persist'
import { BackupList } from './BackupList'
import { MemoryList } from './MemoryList'
import { SearchResults } from './SearchResults'
import { StoredData } from './StoredData'

const TABS = [
  { id: 'memories', label: 'Memories' },
  { id: 'stored', label: 'Stored data' },
  { id: 'backups', label: 'Backups' }
] as const
type TabId = (typeof TABS)[number]['id']

export function MemoryView(): React.JSX.Element {
  const [tab, setTab] = useState<TabId>('memories')
  const [query, setQuery] = useState('')
  const [overview, setOverview] = useState<LibraryOverview | null>(null)
  const look = useCallback(() => {
    flushPersist()
      .then(() => window.jay.library.overview())
      .then(setOverview, (error: unknown) => console.error('Could not look into the library', error))
  }, [])
  useEffect(() => {
    if (tab !== 'memories') look()
  }, [tab, look])

  return (
    <Page
      title="Memory"
      description="What JAY knows about you, and everything it has stored on this computer."
      action={
        <div role="group" aria-label="Part of Memory" className="flex shrink-0 rounded-xl border border-line p-1">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id && !query.trim()}
              onClick={() => {
                setTab(id)
                setQuery('')
              }}
              className="rounded-lg px-3 py-1.5 text-mute transition hover:text-ink aria-pressed:bg-raised aria-pressed:text-cyan"
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      <input
        type="search"
        aria-label="Search everything"
        placeholder="Search memories, conversations and projects"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="field mb-6 py-1.5!"
      />
      {query.trim() ? (
        <SearchResults query={query} />
      ) : tab === 'memories' ? (
        <MemoryList />
      ) : (
        overview && (tab === 'stored' ? <StoredData overview={overview} onChange={look} /> : <BackupList overview={overview} onChange={look} />)
      )}
    </Page>
  )
}
