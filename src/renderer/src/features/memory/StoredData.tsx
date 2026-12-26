import { useState } from 'react'
import { BIN_DAYS, KIND_NAMES, type BinEntry, type LibraryOverview } from '@shared/library'
import type { CollectionName } from '@shared/types'
import { Button, ConfirmButton } from '@/components/Button'
import { formatBytes } from '@/features/assets/size'
import { restoreFromBin } from '@/lib/library'
import { flushPersist } from '@/lib/persist'
import { formatWhen } from '@/lib/time'
import { useUi } from '@/stores/ui'
import { tell, type Notice } from './tell'

const ORDER: CollectionName[] = ['memories', 'conversations', 'projects', 'designs', 'councils']
const QUIET = 'shrink-0 rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink disabled:pointer-events-none disabled:opacity-40'
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

interface Props {
  overview: LibraryOverview
  onChange: () => void
}

/** Everything on the disk: how much it is, and how to take it along or get rid of it. */
export function StoredData({ overview: { counts, versions, bytes, bin }, onChange }: Props): React.JSX.Element {
  const [notice, setNotice] = useState<Notice | null>(null)
  const go = useUi((state) => state.go)
  const save = async (what: CollectionName | 'all'): Promise<void> => {
    await flushPersist()
    setNotice(await tell(window.jay.library.export(what), 'Saved.'))
  }
  const wipe = async (what: CollectionName | 'all'): Promise<void> => {
    await flushPersist()
    setNotice(await tell(window.jay.library.wipe(what), 'Deleted.'))
  }
  const restore = async (entry: BinEntry): Promise<void> => {
    const problem = await restoreFromBin(entry)
    setNotice(problem ? { text: problem, good: false } : { text: `“${entry.title}” is back.`, good: true })
    onChange()
  }
  const purge = async (entries: BinEntry[]): Promise<void> => {
    setNotice(await tell(window.jay.library.purge(entries.map(({ kind, id }) => ({ kind, id }))), 'Deleted for good, also from the backups.'))
    onChange()
  }

  return (
    <>
      {notice && (
        <p role="status" className={`mb-4 ${notice.good ? 'text-cyan' : 'text-amber'}`}>
          {notice.text}
        </p>
      )}
      <ul aria-label="Stored data" className="divide-y divide-line border-y border-line">
        {ORDER.map((kind) => (
          <li key={kind} className="flex items-center gap-1 py-1.5">
            <span className="flex-1">
              {capital(KIND_NAMES[kind].many)} <span className="ml-1 text-mute tabular-nums">{counts[kind]}</span>
            </span>
            <button type="button" aria-label={`Export ${KIND_NAMES[kind].many}`} disabled={counts[kind] === 0} onClick={() => void save(kind)} className={QUIET}>
              Export
            </button>
            <button type="button" aria-label={`Delete all ${KIND_NAMES[kind].many}`} disabled={counts[kind] + bin.filter((entry) => entry.kind === kind).length === 0} onClick={() => void wipe(kind)} className={QUIET}>
              Delete all
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-mute">
        {versions} older {versions === 1 ? 'version' : 'versions'}. {formatBytes(bytes)} in one SQLite file on this computer. The contents are encrypted, and only your password opens them. What you export isn’t, so that other programs can read it.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => void save('all')}>Export everything</Button>
        <Button onClick={() => void window.jay.library.reveal()}>Show the file</Button>
        <Button onClick={() => void wipe('all')}>Delete everything</Button>
      </div>

      <section aria-label="Bin" className="mt-10">
        <div className="mb-2 flex items-center justify-between gap-4">
          <h3 className="font-wide text-lg font-semibold">Bin</h3>
          {bin.length > 0 && <ConfirmButton label="Empty the bin" target="" onConfirm={() => void purge(bin)} />}
        </div>
        {bin.length === 0 ? (
          <p className="text-mute">Empty. What you delete stays here for {BIN_DAYS} days. Memories don’t: those are gone at once.</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {bin.map((entry) => (
              <li key={`${entry.kind} ${entry.id}`} className="flex items-center gap-1 py-1.5">
                <span className="min-w-0 flex-1 truncate">
                  {entry.title || 'Untitled'}{' '}
                  <span className="text-sm text-mute">
                    {KIND_NAMES[entry.kind].one}, deleted {formatWhen(entry.deletedAt)}
                  </span>
                </span>
                <button type="button" aria-label={`Restore ${entry.title}`} onClick={() => void restore(entry)} className="shrink-0 rounded-lg px-3 py-1.5 text-sm text-cyan transition hover:bg-raised">
                  Restore
                </button>
                <ConfirmButton label="Delete for good" target={entry.title} onConfirm={() => void purge([entry])} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Stored elsewhere" className="mt-10 max-w-prose text-mute">
        <h3 className="mb-2 font-wide text-lg font-semibold text-ink">Kept in other sections</h3>
        <p>
          3D model files are in{' '}
          <button type="button" onClick={() => go('assets')} className="text-cyan underline-offset-3 hover:underline">
            Assets
          </button>
          , machines and their files in{' '}
          <button type="button" onClick={() => go('forge')} className="text-cyan underline-offset-3 hover:underline">
            Forge
          </button>
          , and API keys and usage in{' '}
          <button type="button" onClick={() => go('connections')} className="text-cyan underline-offset-3 hover:underline">
            Connections
          </button>
          , and reminders, what you approved and the activity log in{' '}
          <button type="button" onClick={() => go('computer')} className="text-cyan underline-offset-3 hover:underline">
            Computer
          </button>
          . You can delete them there. JAY never stores pictures from your camera or screen, the text of your documents, or recordings of your voice.
        </p>
      </section>
    </>
  )
}
