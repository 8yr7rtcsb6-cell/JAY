import { useCallback, useEffect, useState } from 'react'
import { LOG_PAGE } from '@shared/admin'
import type { OnlineEvent } from '@shared/online'
import { Button } from '@/components/Button'
import { adminApi } from '@/lib/adminApi'
import { OnlineEvents } from '../account/OnlineEvents'

/** Sign-ins of all online accounts, and what went wrong with them. */
export function SignIns(): React.JSX.Element {
  const [events, setEvents] = useState<OnlineEvent[] | null>(null)
  const [isAll, setIsAll] = useState(false)
  const [notice, setNotice] = useState('')
  const load = useCallback(async (before: number | null): Promise<void> => {
    const reply = await adminApi().security(before)
    setNotice(reply.ok ? '' : reply.message)
    if (!reply.ok) return
    setIsAll(reply.value.length < LOG_PAGE)
    setEvents((known) => (before === null ? reply.value : [...(known ?? []), ...reply.value]))
  }, [])
  useEffect(() => void load(null), [load])
  return (
    <>
      {notice && <p role="alert" className="mb-4 text-amber">{notice}</p>}
      {!events && !notice && <p className="text-mute">Loading…</p>}
      {events && <OnlineEvents label="Security activity" events={events} />}
      {events && !isAll && (
        <Button className="mt-4" onClick={() => void load(events.at(-1)?.id ?? null)}>
          Show older
        </Button>
      )}
      <p className="mt-6 text-sm text-mute">Kept for 180 days. Of a network address, the server keeps only the first half.</p>
    </>
  )
}
