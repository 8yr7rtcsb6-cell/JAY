import { IconButton } from '@/components/IconButton'
import { useAdmin } from '@/stores/admin'

/** What JAY's administrator wants everyone to know. Empty most of the time, but it keeps its row. */
export function AppNotice(): React.JSX.Element {
  const notice = useAdmin((state) => state.standing?.settings.notice ?? '')
  const closed = useAdmin((state) => state.closed)
  return (
    <div>
      {notice !== '' && notice !== closed && (
        <div role="status" className="mx-5 mb-3 flex animate-enter items-start gap-3 rounded-xl border border-cyan/40 bg-cyan/10 py-1.5 pr-1.5 pl-4">
          <p className="flex-1 py-1 break-words select-text">
            <span className="text-mute">From JAY’s administrator: </span>
            {notice}
          </p>
          <IconButton icon="close" label="Close this message" onClick={useAdmin.getState().close} />
        </div>
      )}
    </div>
  )
}
