import { useAccount } from '@/stores/account'
import { usePlan } from '@/stores/plan'
import { Plans } from './Plans'

export function PlanCards(): React.JSX.Element {
  const access = usePlan((state) => state.access)
  const { state, busy, choose, buy, manage, cancel } = useAccount()
  // Someone who just signed in has to pick, even if this computer was on a plan before.
  const isDecided = state?.email == null || access.selling === 'live' || access.decided !== null || access.subscription !== null
  const current = isDecided ? access.plan : state?.mustChoose ? null : (state?.choice?.plan ?? null)
  return (
    <Plans
      access={access}
      current={current}
      signedIn={state !== null && state.email !== null}
      waits={busy !== null}
      isPaying={busy === 'buy'}
      usual={state?.choice?.billing ?? 'monthly'}
      onPick={(plan, billing) => void choose({ plan, billing })}
      onBuy={(plan, billing) => void buy({ plan, billing })}
      onManage={() => void manage()}
      onCancel={cancel}
    />
  )
}
