import { Page } from '@/components/Page'
import { SubTabs } from '@/components/SubTabs'
import { usePolling } from '@/lib/usePolling'
import { openProblems, useUltron } from '@/stores/ultron'
import { Health } from './Health'
import { Problems } from './Problems'
import { Repairs } from './Repairs'

const REFRESH_MS = 5000

/** JAY's own health and repairs. Only administrators get here, and the main process checks that again. */
export function UltronView(): React.JSX.Element {
  const { state, tab, notice, said } = useUltron()
  const { refresh, show } = useUltron.getState()
  usePolling(refresh, REFRESH_MS)
  const open = state ? openProblems(state.problems).length : 0
  const tabs = [{ id: 'health', label: 'Health' }, { id: 'problems', label: open > 0 ? `Problems (${open})` : 'Problems' }, { id: 'repairs', label: 'Repairs' }] as const
  return (
    <Page title="ULTRON" description="JAY watches itself, finds out what goes wrong, and repairs its own code when you say yes.">
      <div className="mb-6"><SubTabs label="ULTRON" tabs={tabs} value={tab} onChange={(next) => show({ tab: next })} /></div>
      {notice && <p role="alert" className="mb-5 max-w-prose text-amber">{notice}</p>}
      {said && <p role="status" className="mb-5 max-w-prose text-cyan">{said}</p>}
      {!state ? <p className="text-mute">Looking…</p> : tab === 'health' ? <Health state={state} /> : tab === 'problems' ? <Problems state={state} /> : <Repairs state={state} />}
    </Page>
  )
}
