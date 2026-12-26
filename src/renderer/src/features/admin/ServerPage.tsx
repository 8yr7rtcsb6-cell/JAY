import { useCallback, useEffect, useState } from 'react'
import type { ServerStatus } from '@shared/online'
import { Button } from '@/components/Button'
import { adminApi } from '@/lib/adminApi'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const count = new Intl.NumberFormat('en-GB')

/** Measured by the server while it answers. */
export function ServerPage(): React.JSX.Element {
  const [status, setStatus] = useState<ServerStatus | null>(null)
  const [notice, setNotice] = useState('')
  const load = useCallback(async (): Promise<void> => {
    const reply = await adminApi().status()
    setNotice(reply.ok ? '' : reply.message)
    setStatus(reply.ok ? reply.value : null)
  }, [])
  useEffect(() => void load(), [load])
  if (!status) return <p role={notice ? 'alert' : undefined} className={notice ? 'text-amber' : 'text-mute'}>{notice || 'Asking the server…'}</p>
  const lines: [string, string, boolean?][] = [
    ['JAY’s server', `Answering, version ${status.version}`],
    ['Database', `PostgreSQL ${status.postgres}, answered in ${count.format(status.databaseMs)} ms, running since ${when.format(status.since)}`],
    ['Space used', `${count.format(Math.round(status.bytes / 1e6))} MB, with ${count.format(status.items)} items in cloud copies`],
    ['Signed in now', `${count.format(status.sessions)} ${status.sessions === 1 ? 'device' : 'devices'}`],
    ['Sign-ins in 24 hours', count.format(status.signIns)],
    ['Wrong passwords and codes in 24 hours', count.format(status.failures), status.failures > 20],
    ['Paused after too many tries', status.paused === 0 ? 'Nobody' : count.format(status.paused), status.paused > 0],
    ['Emails that failed in 24 hours', status.mailFailures === 0 ? 'None' : `${count.format(status.mailFailures)}. Supabase’s own mail only reaches members of the project’s team, so set up a mail server there.`, status.mailFailures > 0]
  ]
  return (
    <>
      <dl className="divide-y divide-line border-y border-line">
        {lines.map(([name, text, isAlert]) => (
          <div key={name} className="grid gap-x-6 py-2.5 sm:grid-cols-[16rem_1fr]">
            <dt className="text-mute">{name}</dt>
            <dd className={isAlert ? 'text-amber' : ''}>{text}</dd>
          </div>
        ))}
      </dl>
      <Button className="mt-4" onClick={() => void load()}>
        Measure again
      </Button>
    </>
  )
}
