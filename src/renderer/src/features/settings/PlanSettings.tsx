import { useEffect } from 'react'
import { AccountPanel } from '@/features/account/SignIn'
import { TeamPanel } from '@/features/account/TeamPanel'
import { PlanCards } from '@/features/account/PlanCards'
import { useAccount } from '@/stores/account'
import { OwnerSetup } from '@/features/admin/OwnerSetup'
import { useAdmin } from '@/stores/admin'
import { usePlan } from '@/stores/plan'
import { Group } from './fields'

export function PlanSettings(): React.JSX.Element {
  const access = usePlan((state) => state.access)
  const isIn = useAccount((state) => state.state?.email != null)
  const mustChoose = useAccount((state) => state.state?.mustChoose ?? false)
  // Something can have changed since JAY last asked.
  useEffect(() => {
    const refresh = (): void => void useAdmin.getState().refresh()
    refresh()
    // They may come back from Stripe's page, where they changed something.
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  return (
    <>
      <Group title="Account">
        <AccountPanel />
      </Group>
      <Group title="Plans" {...(mustChoose && access.mayPick ? { about: 'Pick the one you want. You can change it here at any time.' } : {})}>
        <PlanCards />
      </Group>
      {isIn && (
        <Group title="Team">
          <TeamPanel ask={window.jay.account.team} onChange={() => useAdmin.getState().refresh()} isPaying={access.subscription !== null} />
        </Group>
      )}
      <Group title="What a plan never changes">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>What Claude, ChatGPT or another service charges for your API key is between you and that service. No plan includes it, and JAY adds nothing to it.</li>
          <li>Your work stays yours. Whatever your plan, you can always open, export and delete everything you made.</li>
          <li>You can always watch, pause and stop a machine.</li>
        </ul>
      </Group>
      {isIn && (
        <Group title="Owner of JAY">
          <OwnerSetup />
        </Group>
      )}
    </>
  )
}
