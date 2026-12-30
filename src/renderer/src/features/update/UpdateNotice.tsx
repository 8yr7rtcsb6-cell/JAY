import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { useUi } from '@/stores/ui'
import { useUpdate } from '@/stores/update'

/** Says that a new version is ready, or that one didn't work. Empty most of the time. */
export function UpdateNotice(): React.JSX.Element | null {
  const view = useUpdate((state) => state.view)
  const closed = useUpdate((state) => state.closed)
  const { install, close } = useUpdate.getState()
  if (!view) return null
  const { phase, latest, wentBack } = view
  const isNew = (phase === 'ready' || phase === 'installer') && latest !== closed
  if (!wentBack && !isNew) return null
  return (
    <div role="status" className="mx-5 mb-3 flex animate-enter items-center gap-3 rounded-xl border border-line bg-raised py-1.5 pr-1.5 pl-4">
      <p className="flex-1 py-1">
        {wentBack
          ? `JAY ${wentBack.from} didn’t start properly on this computer, so JAY went back to ${wentBack.to}. Your work is all here.`
          : phase === 'ready'
            ? `JAY ${latest} is ready. JAY saves your work, then restarts.`
            : `JAY ${latest} is out. This one needs the new installer.`}
      </p>
      {!wentBack && (
        <>
          <Button onClick={() => useUi.getState().openSettings('about')}>What’s new</Button>
          {phase === 'ready' && <Button primary onClick={() => void install()}>Restart and update</Button>}
        </>
      )}
      <IconButton icon="close" label="Close this message" onClick={close} />
    </div>
  )
}
