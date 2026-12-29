import { firstWith, PLAN_NAMES, PREMIUM, type PremiumId } from '@shared/plans'
import { usePlan } from '@/stores/plan'
import { useUi } from '@/stores/ui'

/** Says that something needs a larger plan. Shows nothing when the user has it. */
export function PlanNote({ feature, children, className = '' }: { feature: PremiumId; children?: string; className?: string }): React.JSX.Element | null {
  const allowed = usePlan((state) => state.access.premium[feature])
  const open = useUi((state) => state.openSettings)
  if (allowed) return null
  return (
    <p className={`text-sm text-mute ${className}`}>
      {children ?? `${PREMIUM[feature].name} belong to ${PLAN_NAMES[firstWith(feature)]}.`}{' '}
      <button type="button" onClick={() => open('plans')} className="text-cyan underline underline-offset-3">
        See the plans
      </button>
    </p>
  )
}
