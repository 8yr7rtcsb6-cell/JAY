import { useState } from 'react'
import { isSold, PLAN_FEATURES, PLAN_IDS, PLAN_NAMES, PLAN_SHORT, PRICES, priceText, rankOf, type Access, type Billing, type PlanId, type SoldPlan, type Subscription } from '@shared/plans'
import { Button } from '@/components/Button'
import { Choices } from '@/components/Choices'

const BILLING = [
  { id: 'monthly', name: 'Monthly', about: 'Cancel at any time' },
  { id: 'annual', name: 'Annual', about: 'About two months less to pay than monthly' }
] as const satisfies { id: Billing; name: string; about: string }[]
const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' })

const priceOf = (plan: SoldPlan, billing: Billing): string => `${priceText(PRICES[plan][billing])} a ${billing === 'annual' ? 'year' : 'month'}`

/** What goes on with a plan someone pays for. */
function Paying({ subscription: { plan, billing, paidUntil, state } }: { subscription: Subscription }): React.JSX.Element {
  const until = day.format(paidUntil)
  return state === 'unpaid' ? (
    <p role="status" className="text-amber">The last payment for {PLAN_NAMES[plan]} failed. Stripe tries again. Check your card under “Manage or cancel”, or the plan ends on {until}.</p>
  ) : (
    <p role="status" className="text-cyan">
      {state === 'ending' ? `You cancelled ${PLAN_NAMES[plan]}. You have it until ${until}, and nothing more is charged.` : `You pay ${priceOf(plan, billing)} for ${PLAN_NAMES[plan]}. The next payment is on ${until}.`}
    </p>
  )
}

interface Props {
  access: Access
  /** The plan to mark as theirs. Null while they still have to pick. */
  current: PlanId | null
  signedIn: boolean
  waits: boolean
  /** Stripe's page is open in the browser. */
  isPaying?: boolean
  usual?: Billing
  /** Missing where plans aren't picked, such as on the web page. */
  onPick?: (plan: PlanId, billing: Billing) => void
  onBuy: (plan: SoldPlan, billing: Billing) => void
  onManage: () => void
  onCancel?: () => void
}

/** All four plans, with a button for each that can be had. */
export function Plans({ access, current, signedIn, waits, isPaying = false, usual = 'monthly', onPick, onBuy, onManage, onCancel }: Props): React.JSX.Element {
  const [billing, setBilling] = useState<Billing>(usual)
  const { selling, plan: mine, decided, mayPick, until, subscription } = access
  const isTest = selling === 'test'
  const isClosed = decided === 'revoked' || decided === 'suspended'

  const manage = (
    <Button disabled={waits} onClick={onManage}>
      Manage or cancel
    </Button>
  )
  const buttons = (plan: PlanId): React.ReactNode => {
    if (isClosed) return null
    if (subscription) return plan === subscription.plan ? manage : isSold(plan) && rankOf(plan) > rankOf(mine) ? <p className="text-sm text-mute">Change to it under “Manage or cancel”. Stripe counts what you already paid.</p> : null
    if (isSold(plan) && signedIn && (isTest || (selling === 'live' && rankOf(plan) > rankOf(mine)))) {
      return (
        <Button primary={plan === 'professional'} disabled={waits} onClick={() => onBuy(plan, billing)}>
          {isTest ? 'Try the payment for' : 'Subscribe to'} {PLAN_SHORT[plan]}, {priceOf(plan, billing)}
        </Button>
      )
    }
    if (isTest || !onPick || !mayPick || plan === current) return null
    return (
      <Button primary={plan === 'professional'} disabled={waits || (!signedIn && plan !== 'community')} onClick={() => onPick(plan, billing)}>
        Choose {PLAN_SHORT[plan]}
        {plan !== 'community' && ', free for now'}
      </Button>
    )
  }
  const price = (plan: PlanId): string => (plan === 'community' ? 'Free' : mayPick && selling === null ? `Free now, later ${priceOf(plan, billing)}` : priceOf(plan, billing))

  return (
    <div className="space-y-4">
      {subscription && <Paying subscription={subscription} />}
      {decided === 'granted' && (
        <p role="status" className="text-cyan">You have {PLAN_NAMES[mine]} for free{until === null ? '' : ` until ${day.format(until)}`}, from JAY’s administrator.</p>
      )}
      {decided === 'team' && <p role="status" className="text-cyan">You have {PLAN_NAMES[mine]} through your team.{subscription && ' You also pay for a plan of your own. Cancel it if you don’t need both.'}</p>}
      {decided === 'revoked' && <p role="status" className="text-amber">JAY’s administrator set this account to Community. Your work stays yours, and you can open, export and delete all of it.</p>}
      {decided === 'suspended' && <p role="status" className="text-amber">JAY’s administrator suspended this account. JAY works as Community, and nothing new goes to your cloud copy. Your work stays yours.</p>}
      {signedIn && !selling && !decided && !subscription && !mayPick && <p role="status">You can’t subscribe yet, because payments aren’t switched on. Community is free and works now.</p>}
      {isTest && <p role="status" className="text-amber">Payments are being tried out. Only administrators see this. No real card is charged: pay with Stripe’s test card 4242 4242 4242 4242.</p>}
      {mayPick && selling === null && (
        <div className="rounded-xl border border-cyan/40 bg-cyan/10 p-4">
          <p className="font-medium">Every plan is free for now</p>
          <p className="mt-1 text-mute">Payments aren’t switched on yet. Picking a plan isn’t a subscription: once plans cost money, you go back to Community, and nothing is charged unless you subscribe yourself.</p>
        </div>
      )}
      {isPaying && (
        <div role="status" className="rounded-xl border border-cyan/40 bg-cyan/10 p-4">
          <p className="font-medium">Pay on Stripe’s page in your browser</p>
          <p className="mt-1 mb-3 text-mute">JAY opens your plan by itself once the payment arrived. You can also close this: it arrives anyway.</p>
          {onCancel && <Button onClick={onCancel}>Stop waiting</Button>}
        </div>
      )}
      {!signedIn && <p role="status">You have Community. The other plans belong to an online account, which is free. Sign in or create one above.</p>}
      <Choices label="Prices" options={BILLING} value={billing} onChange={setBilling} />
      {PLAN_IDS.map((plan, index) => {
        const before = PLAN_IDS[index - 1]
        const isMine = plan === current
        return (
          <section key={plan} aria-label={PLAN_NAMES[plan]} className={`rounded-xl border p-4 ${isMine ? 'border-cyan' : 'border-line'}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <h4 className="font-wide text-lg font-semibold">{PLAN_NAMES[plan]}</h4>
              <p className="tabular-nums">{price(plan)}</p>
            </div>
            {before && <p className="mt-1 text-sm text-mute">Everything in {PLAN_SHORT[before]}, and:</p>}
            <ul className="mt-3 space-y-2">
              {PLAN_FEATURES[plan].map(({ name, about, ready = true }) => (
                <li key={name}>
                  {name}
                  {!ready && <span className="text-mute"> (not built yet)</span>}
                  <span className="block text-sm text-mute">{about}</span>
                </li>
              ))}
            </ul>
            <div className="mt-4 space-y-3 empty:hidden">
              {isMine && <p className="text-cyan">This is your plan</p>}
              {buttons(plan)}
            </div>
          </section>
        )
      })}
      {selling && !isClosed && (
        <p className="text-sm text-mute">
          A plan renews by itself until you cancel, and then runs to the end of what you paid for. You pay on the page of Stripe, a payment service. JAY never sees your card.
        </p>
      )}
          </div>
  )
}
