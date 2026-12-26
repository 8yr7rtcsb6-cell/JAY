import type { CloudState } from '@shared/types'
import { useCloud } from '@/stores/cloud'
import { CapField } from './CapField'
import { LimitField } from './LimitField'
import { UsageTable } from './UsageTable'
import { currentMonth, spentThisMonth } from './month'

/** What was used, and where it stops. */
export function Spending({ state }: { state: CloudState }): React.JSX.Element {
  const change = useCloud((store) => store.change)
  const { caps } = state
  const setCaps = (patch: Partial<typeof caps>): void => void change({ type: 'caps', caps: { ...caps, ...patch } })
  return (
    <>
      <UsageTable usage={state.usage} currentMonth={currentMonth()} />
      <section aria-label="Limits" className="space-y-5 border-t border-line py-6">
        <h3 className="font-wide text-lg font-semibold">Limits for all services together</h3>
        <LimitField
          label="Total monthly limit"
          spent={spentThisMonth(state)}
          limit={state.totalLimit}
          onChange={(limit) => void change({ type: 'limit', provider: null, limit })}
        />
        <CapField
          label="Estimated cost per question"
          hint="Counts everyone who works on it, also a whole council."
          money
          value={caps.perQuestion}
          onChange={(perQuestion) => setCaps({ perQuestion })}
        />
        <CapField
          label="Paid requests per day"
          hint={`${state.requestsToday} sent today. A council with three paid seats and a paid chair takes 8.`}
          value={caps.perDay}
          onChange={(perDay) => setCaps({ perDay })}
        />
        <CapField label="Paid requests per minute" hint="Stops anything that runs out of hand." value={caps.perMinute} onChange={(perMinute) => setCaps({ perMinute })} />
        <p className="text-sm text-mute">
          JAY shortens or refuses a reply that could pass a limit. Costs are worked out from the tokens each service reports and list prices from {state.pricesDate}, so
          your bill can differ a little. For a hard stop, set a limit in the service’s own account too.
        </p>
      </section>
    </>
  )
}
