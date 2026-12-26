import { useEffect, useState } from 'react'
import type { Version } from '@shared/library'
import { Button, ConfirmButton } from '@/components/Button'
import { goBackTo } from '@/lib/library'
import { flushPersist } from '@/lib/persist'
import { formatWhen } from '@/lib/time'
import { countLabel, type Work } from './work'
import { WorkPicture } from './WorkPicture'

const FIRST = 6

/** Older states of one piece of work. */
export function Versions({ work: { kind, id, updatedAt } }: { work: Work }): React.JSX.Element {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [all, setAll] = useState(false)
  const [name, setName] = useState('')
  const [notice, setNotice] = useState<{ text: string; good: boolean } | null>(null)

  useEffect(() => {
    let current = true
    const look = async (): Promise<void> => {
      await flushPersist()
      const reply = await window.jay.library.versions({ kind, id })
      // Something that was never changed isn't saved yet, so it has none.
      if (current) setVersions(reply.ok ? reply.value : [])
    }
    look().catch((error: unknown) => console.error('Could not read the versions', error))
    return () => {
      current = false
    }
  }, [kind, id, updatedAt])

  const keep = async (): Promise<void> => {
    await flushPersist()
    const reply = await window.jay.library.keepVersion({ kind, id }, name.trim())
    if (!reply.ok) return setNotice({ text: 'There’s nothing to keep yet. Change something first.', good: false })
    setName('')
    setNotice(null)
    setVersions(reply.value)
  }
  const goBack = async ({ number, at }: Version): Promise<void> => {
    const problem = await goBackTo(kind, id, number)
    setNotice(problem ? { text: problem, good: false } : { text: `Back to ${formatWhen(at)}. How it was before is in this list too.`, good: true })
  }
  const remove = async (number: number): Promise<void> => {
    const reply = await window.jay.library.removeVersion(number)
    if (reply.ok) setVersions((before) => before?.filter((entry) => entry.number !== number) ?? null)
  }
  const shown = all ? versions : versions?.slice(0, FIRST)

  return (
    <section aria-label="Versions">
      <h4 className="mb-2 font-medium">Versions</h4>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void keep()
        }}
        className="mb-3 flex gap-2"
      >
        <input aria-label="Name for this version" placeholder="Name this version" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className="field py-1.5! text-sm" />
        <Button type="submit" className="py-1.5! text-sm" disabled={!name.trim()}>
          Keep
        </Button>
      </form>
      {notice && (
        <p role="status" className={`mb-2 text-sm ${notice.good ? 'text-cyan' : 'text-amber'}`}>
          {notice.text}
        </p>
      )}
      {versions?.length === 0 && <p className="text-sm text-mute">JAY keeps one every few minutes while you work.</p>}
      <ul className="space-y-2">
        {shown?.map((version) => (
          <li key={version.number} className="flex items-start gap-2.5">
            <WorkPicture kind={kind} url={version.picture} className="w-14 shrink-0 rounded-md" />
            <span className="min-w-0 flex-1 text-sm">
              <span className={`block truncate ${version.label ? 'font-medium' : ''}`}>{version.label ?? formatWhen(version.at)}</span>
              <span className="block truncate text-mute">
                {version.label && `${formatWhen(version.at)}, `}
                {countLabel(kind, version.count)}
              </span>
              {/* Below the name: beside it there is only room for half of it. */}
              <span className="-ml-2 flex">
            <button
                  type="button"
                  aria-label={`Go back to ${version.label ?? formatWhen(version.at)}`}
                  onClick={() => void goBack(version)}
                  className="rounded-lg px-2 py-1 text-sm text-cyan transition hover:bg-raised"
                >
                  Go back
                </button>
                {version.label && <ConfirmButton label="Delete" target={version.label} onConfirm={() => void remove(version.number)} />}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {versions && versions.length > FIRST && !all && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 text-sm text-cyan underline-offset-3 hover:underline">
          Show all {versions.length}
        </button>
      )}
    </section>
  )
}
