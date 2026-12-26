import { ONLINE_ALERTS, ONLINE_EVENTS, type OnlineEvent } from '@shared/online'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** What the server wrote down, newest first. `own` leaves out whose it is. */
export function OnlineEvents({ label, events, own }: { label: string; events: OnlineEvent[]; own?: boolean }): React.JSX.Element {
  if (events.length === 0) return <p className="text-mute">Nothing yet.</p>
  return (
    <ul aria-label={label} className="divide-y divide-line border-y border-line">
      {events.map(({ id, at, type, detail, device, network, email, hasAccount }) => {
        const isAlert = ONLINE_ALERTS.includes(type)
        const who = own ? '' : (email ?? (hasAccount ? 'a deleted account' : 'an email without an account'))
        return (
          <li key={id} className="flex items-baseline gap-3 py-2">
            <span aria-hidden className={`w-3 shrink-0 text-center font-bold ${isAlert ? 'text-amber' : 'text-mute'}`}>
              {isAlert ? '!' : '·'}
            </span>
            <span className="min-w-0 flex-1">
              {isAlert && <span className="sr-only">Alert: </span>}
              {ONLINE_EVENTS[type] ?? type}
              <span className="block text-sm break-words text-mute">{[who, detail, device, network].filter((part) => part).join(', ')}</span>
            </span>
            <time dateTime={new Date(at).toISOString()} className="shrink-0 text-sm text-mute tabular-nums">
              {when.format(at)}
            </time>
          </li>
        )
      })}
    </ul>
  )
}
