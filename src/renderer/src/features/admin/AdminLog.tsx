import { useCallback, useEffect, useState } from 'react'
import { ADMIN_ALERTS, ADMIN_EVENTS, INTEGRATIONS, LOG_PAGE, readAppSettings, type AdminEvent } from '@shared/admin'
import { PREMIUM } from '@shared/plans'
import { CLOUD_PROVIDERS } from '@shared/providers'
import { Button } from '@/components/Button'
import { adminApi } from '@/lib/adminApi'

const listFormat = new Intl.ListFormat('en')
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const GONE = 'a deleted account'

/** The database keeps the settings as they were saved. */
function settingsText(detail: string): string {
  let saved: unknown
  try {
    saved = JSON.parse(detail)
  } catch {
    // Longer than the log keeps.
    return ''
  }
  const { openProfessional, community, blockedProviders, blockedIntegrations, notice } = readAppSettings(saved)
  const off = [...CLOUD_PROVIDERS.filter(({ id }) => blockedProviders.includes(id)).map(({ name }) => name), ...blockedIntegrations.map((id) => INTEGRATIONS[id].name)]
  return [
    `Professional ${openProfessional ? 'free to pick' : 'only from an administrator'}`,
    community.length > 0 && `Community also has ${listFormat.format(community.map((id) => PREMIUM[id].name))}`,
    off.length > 0 && `Off: ${listFormat.format(off)}`,
    notice && `Message: ${notice}`
  ].filter((part) => part).join('. ')
}

function describe({ action, detail, actor, byDashboard, subject, hasSubject }: AdminEvent): string {
  const about = action === 'refused' ? '' : action === 'settings' ? settingsText(detail) : detail
  return [hasSubject && (subject ?? GONE), `by ${byDashboard ? 'someone with the Supabase dashboard' : (actor ?? GONE)}`, about].filter((part) => part).join(', ')
}

/** Kept in the database. Nobody can change it from JAY, the owner neither. */
export function AdminLog(): React.JSX.Element {
  const [events, setEvents] = useState<AdminEvent[] | null>(null)
  const [isAll, setIsAll] = useState(false)
  const [notice, setNotice] = useState('')
  const load = useCallback(async (before: number | null): Promise<void> => {
    const reply = await adminApi().log(before)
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
      {events && (
        <ul aria-label="Changes" className="divide-y divide-line border-y border-line">
          {events.map((event) => {
            const isAlert = ADMIN_ALERTS.includes(event.action)
            return (
              <li key={event.id} className="flex items-baseline gap-3 py-2">
                <span aria-hidden className={`w-3 shrink-0 text-center font-bold ${isAlert ? 'text-amber' : 'text-mute'}`}>
                  {isAlert ? '!' : '·'}
                </span>
                <span className="min-w-0 flex-1">
                  {isAlert && <span className="sr-only">Alert: </span>}
                  {ADMIN_EVENTS[event.action] ?? event.action}
                  <span className="block text-sm break-words text-mute">{describe(event)}</span>
                </span>
                <time dateTime={new Date(event.at).toISOString()} className="shrink-0 text-sm text-mute tabular-nums">
                  {when.format(event.at)}
                </time>
              </li>
            )
          })}
        </ul>
      )}
      {events && !isAll && (
        <Button className="mt-4" onClick={() => void load(events.at(-1)?.id ?? null)}>
          Show older
        </Button>
      )}
      <p className="mt-6 text-sm text-mute">What people do with JAY on their own computers isn’t here, because JAY never sends it. Sign-ins to online accounts are under Security.</p>
    </>
  )
}
