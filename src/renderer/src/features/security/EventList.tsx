import { EVENTS, type NamedEvent } from '@shared/security'

const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface Props {
  label: string
  events: NamedEvent[]
  empty: string
  /** Leaves out whose event it is, for someone's own list. */
  own?: boolean
}

/** Newest first. A symbol says how serious it is, not only the colour. */
export function EventList({ label, events, empty, own }: Props): React.JSX.Element {
  if (events.length === 0) return <p className="text-mute">{empty}</p>
  return (
    <ul aria-label={label} className="divide-y divide-line border-y border-line">
      {events.map((event, index) => {
        const [level, words] = EVENTS[event.type]
        const who = [event.detail, !own && event.account !== null && (event.email ?? 'a deleted account'), event.by !== null && event.by !== event.account && `by ${event.byEmail ?? 'a deleted account'}`].filter((part) => part)
        return (
          <li key={`${event.at} ${index}`} className="flex items-baseline gap-3 py-2">
            <span aria-hidden className={`w-3 shrink-0 text-center font-bold ${level === 'info' ? 'text-mute' : 'text-amber'}`}>
              {level === 'alert' ? '!' : level === 'warn' ? '△' : '·'}
            </span>
            <span className="min-w-0 flex-1">
              {level === 'alert' && <span className="sr-only">Alert: </span>}
              {words}
              {who.length > 0 && <span className="block text-sm break-words text-mute">{who.join(', ')}</span>}
            </span>
            <time dateTime={new Date(event.at).toISOString()} className="shrink-0 text-sm text-mute tabular-nums">
              {format.format(event.at)}
            </time>
          </li>
        )
      })}
    </ul>
  )
}
