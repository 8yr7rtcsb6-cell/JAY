import { useEffect, useState } from 'react'
import type { WorkReply } from '@shared/engineering'
import type { OnlineSession } from '@shared/online'
import { ConfirmButton } from '@/components/Button'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface Props {
  load: () => Promise<WorkReply<OnlineSession[]>>
  end: (id: string) => Promise<WorkReply<OnlineSession[]>>
}

/** Where someone is signed in, with a way to end each of them. */
export function Devices({ load, end }: Props): React.JSX.Element {
  const [sessions, setSessions] = useState<OnlineSession[] | null>(null)
  const [notice, setNotice] = useState('')
  const show = (reply: WorkReply<OnlineSession[]>): void => {
    setNotice(reply.ok ? '' : reply.message)
    if (reply.ok) setSessions(reply.value)
  }
  // Asked once per visit. `load` is a new function on every drawing.
  useEffect(() => void load().then(show), [])
  return (
    <>
      {notice && <p role="alert" className="text-amber">{notice}</p>}
      {!sessions && !notice && <p className="text-mute">Loading…</p>}
      {sessions && (
        <ul aria-label="Devices" className="divide-y divide-line border-y border-line">
          {sessions.map(({ id, device, seenAt, until, current }) => (
            <li key={id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                {device || 'An unknown device'} {current && <span className="text-cyan">This one</span>}
                <span className="block text-sm text-mute">
                  Last used {when.format(seenAt)}. Ends {when.format(until)} if it isn’t used.
                </span>
              </span>
              {!current && <ConfirmButton label="Sign out" target={device || 'this device'} onConfirm={() => void end(id).then(show)} />}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
