import { useEffect, useState } from 'react'
import { KIND_NAMES, type LibraryOverview } from '@shared/library'
import type { CollectionName } from '@shared/types'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'
import { formatBytes } from '@/features/assets/size'
import { ShareMemories } from '@/features/connections/ConnectionsView'
import { flushPersist } from '@/lib/persist'
import { formatWhen } from '@/lib/time'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'
import { Group } from './fields'

const ORDER: CollectionName[] = ['memories', 'conversations', 'projects', 'designs', 'councils']

export function RememberSwitches(): React.JSX.Element {
  const { recall, suggestMemories } = useSystem((state) => state.settings)
  const update = useSystem((state) => state.updateSettings)
  return (
    <>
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
    </>
  )
}

export function MemorySettings(): React.JSX.Element {
  const [overview, setOverview] = useState<LibraryOverview | null>(null)
  const go = useUi((state) => state.go)
  useEffect(() => {
    flushPersist()
      .then(() => window.jay.library.overview())
      .then(setOverview, (error: unknown) => console.error('Could not look into the library', error))
  }, [])
  const latest = overview?.backups[0]
  return (
    <>
      <Group>
        <RememberSwitches />
        <ShareMemories />
      </Group>
      <Group title="Stored on this computer">
        {overview && (
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 tabular-nums">
            {ORDER.map((kind) => (
              <div key={kind} className="contents">
                <dt className="text-mute first-letter:uppercase">{KIND_NAMES[kind].many}</dt>
                <dd className="text-right">{overview.counts[kind]}</dd>
              </div>
            ))}
            <dt className="text-mute">Size</dt>
            <dd className="text-right">{formatBytes(overview.bytes)}</dd>
            <dt className="text-mute">Last backup</dt>
            <dd className="text-right">{latest ? formatWhen(latest.at) : 'None yet'}</dd>
          </dl>
        )}
        <Button onClick={() => go('memory')}>Open Memory</Button>
        <p className="text-sm text-mute">There you can read, search, edit, export and delete all of it, and go back to a backup.</p>
      </Group>
    </>
  )
}
