import type { ComputerChange, Reminder, Repeat } from '@shared/computer'
import { ConfirmButton } from '@/components/Button'

const REPEATS: Record<Repeat, string> = { never: '', daily: 'every day', weekdays: 'every weekday', weekly: 'every week' }
const when = (at: number): string => new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function ReminderList({ reminders, change }: { reminders: Reminder[]; change: (change: ComputerChange) => void }): React.JSX.Element {
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-mute">
        Say or type “remind me tomorrow at 9 to call Sam”. JAY has to be open to remind you. What came due while it was closed shows up when you open it.
      </p>
      {reminders.length === 0 ? (
        <p className="text-mute">No reminders.</p>
      ) : (
        <ul aria-label="Reminders" className="divide-y divide-line border-y border-line">
          {reminders.map(({ id, text, at, repeat, due }) => (
            <li key={id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="wrap-anywhere">{text}</p>
                <p className={`text-sm ${due ? 'text-cyan' : 'text-mute'}`}>
                  {due ? 'Due since ' : ''}{when(at)}{repeat !== 'never' && `, ${REPEATS[repeat]}`}
                </p>
              </div>
              <ConfirmButton label="Delete" target={text} onConfirm={() => change({ type: 'remove-reminder', id })} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
