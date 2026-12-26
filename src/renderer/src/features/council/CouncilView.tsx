import { Button } from '@/components/Button'
import { Page } from '@/components/Page'
import { useCouncil } from '@/stores/council'
import { CouncilForm } from './CouncilForm'
import { CouncilResult } from './CouncilResult'
import { PastCouncils } from './PastCouncils'

export function CouncilView(): React.JSX.Element {
  const current = useCouncil((state) => state.current)
  const running = useCouncil((state) => state.running)
  const { stop, close } = useCouncil.getState()

  return (
    <Page
      title="JAY Council"
      description="Specialists answer your question on their own, critique each other, and JAY combines the best of it."
      action={
        current &&
        (running ? (
          <Button onClick={stop} className="shrink-0">
            Stop
          </Button>
        ) : (
          <Button onClick={close} className="shrink-0">
            New question
          </Button>
        ))
      }
    >
      {current ? (
        <CouncilResult key={current.id} session={current} running={running} />
      ) : (
        <>
          <CouncilForm />
          <PastCouncils />
        </>
      )}
    </Page>
  )
}
