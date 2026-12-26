import { useEffect, useState } from 'react'
import type { RecoveryNote as Note } from '@shared/ultron'
import { IconButton } from '@/components/IconButton'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const describe = ({ what, from }: Note): string =>
  ({
    undone: 'JAY didn’t start properly after its last repair, so it took the repair back.',
    restored: `JAY failed to start several times, so it went back to the version that worked${from ? ` on ${when.format(from)}` : ''}.`,
    safe: 'JAY failed to start several times and runs in safe mode now, without the graphics card. An administrator finds out more under ULTRON.'
  })[what]

/** What JAY did by itself at the start. Everybody sees it, also before signing in, until it was closed. */
export function RecoveryNote(): React.JSX.Element | null {
  const [note, setNote] = useState<Note | null>(null)
  useEffect(() => void window.jay.ultron.note().then(setNote, () => undefined), [])
  if (!note) return null
  return (
    <div role="status" className="fixed top-14 left-1/2 z-40 flex w-max max-w-[min(46rem,90%)] -translate-x-1/2 animate-enter items-center gap-3 rounded-xl border border-amber/60 bg-raised py-1.5 pr-1.5 pl-4 shadow-xl">
      <p>{describe(note)}</p>
      <IconButton
        icon="close"
        label="Close this message"
        onClick={() => {
          setNote(null)
          void window.jay.ultron.seen()
        }}
      />
    </div>
  )
}
