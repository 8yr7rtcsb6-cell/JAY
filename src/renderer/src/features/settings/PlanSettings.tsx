import { useEffect } from 'react'
import { AccountPanel } from '@/features/account/SignIn'
import { PlanCards } from '@/features/account/PlanCards'
import { useAccount } from '@/stores/account'
import { usePlan } from '@/stores/plan'
import { Group } from './fields'

export function PlanSettings(): React.JSX.Element {
  const { access, load } = usePlan()
  const mustChoose = useAccount((state) => state.state?.mustChoose ?? false)
  // A paid period can have ended since JAY started.
  useEffect(() => void load(), [load])
  const { charging, subscription } = access

  return (
    <>
      <Group title="Account">
        <AccountPanel />
      </Group>
      <Group title="Plans" {...(mustChoose && !charging ? { about: 'Pick the one you want. You can change it here at any time.' } : {})}>
        {subscription && <p>Paid until {new Date(subscription.paidUntil).toLocaleDateString('en-GB', { dateStyle: 'long' })}.</p>}
        <PlanCards />
      </Group>
      <Group title="What a plan never changes">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>What Claude, ChatGPT or another service charges for your API key is between you and that service. No plan includes it, and JAY adds nothing to it.</li>
          <li>Your work stays yours. Without Professional you can still open, export and delete everything you made.</li>
          <li>You can always watch, pause and stop a machine.</li>
        </ul>
      </Group>
    </>
  )
}
