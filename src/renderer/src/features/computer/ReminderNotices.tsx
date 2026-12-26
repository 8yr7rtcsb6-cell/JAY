import { Button } from '@/components/Button'
import { formatWhen } from '@/lib/time'
import { useComputer } from '@/stores/computer'
import { useUi } from '@/stores/ui'

const MOST = 3

/** What is due, until somebody says so. Beside the message box, where it is in sight in every section. It also shows what came due while JAY was closed. */
export function ReminderNotices(): React.JSX.Element | null {
  const reminders = useComputer(({ state }) => state?.reminders)
  const due = reminders?.filter((entry) => entry.due) ?? []
  const { change } = useComputer.getState()
  return (
    <>
      {due.slice(0, MOST).map(({ id, text, at }) => (
        <div key={id} role="alert" className="flex animate-enter flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-cyan/60 bg-raised py-1.5 pr-1.5 pl-4">
          <p className="min-w-0 flex-1 basis-48 wrap-anywhere">
            {text} <span className="text-sm whitespace-nowrap text-mute">{formatWhen(at)}</span>
          </p>
          <Button primary className="shrink-0 py-1.5! text-sm" onClick={() => void change({ type: 'finish-reminder', id })}>Done</Button>
          <Button className="shrink-0 bg-line! py-1.5! text-sm" onClick={() => void change({ type: 'snooze-reminder', id })}>In 10 minutes</Button>
        </div>
      ))}
      {due.length > MOST && (
        <button type="button" onClick={() => useUi.getState().go('computer')} className="w-fit text-sm text-mute hover:text-cyan">
          And {due.length - MOST} more
        </button>
      )}
    </>
  )
}
