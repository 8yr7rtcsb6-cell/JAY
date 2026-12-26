import { useState } from 'react'
import { COMMUNITY, periodEnd, PLAN_NAMES, PREMIUM, PRICES, priceText, type Billing, type PlanId } from '@shared/plans'
import { Button } from '@/components/Button'
import { Choices } from '@/components/Choices'
import { useAccount } from '@/stores/account'
import { usePlan } from '@/stores/plan'

const YEARLY_SAVING = PRICES.monthly * 12 - PRICES.annual
const BILLING = [
  { id: 'monthly', name: 'Monthly', about: `${priceText(PRICES.monthly)} a month` },
  { id: 'annual', name: 'Annual', about: `${priceText(PRICES.annual)} a year, ${priceText(YEARLY_SAVING)} less than paying monthly` }
] as const satisfies { id: Billing; name: string; about: string }[]

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' })

interface CardProps {
  plan: PlanId
  price: string
  intro?: string
  features: readonly { name: string; about: string; ready?: boolean }[]
  current: boolean
  children?: React.ReactNode
}

function Card({ plan, price, intro, features, current, children }: CardProps): React.JSX.Element {
  return (
    <section aria-label={PLAN_NAMES[plan]} className={`rounded-xl border p-4 ${current ? 'border-cyan' : 'border-line'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h4 className="font-wide text-lg font-semibold">{PLAN_NAMES[plan]}</h4>
        <p className="tabular-nums">{price}</p>
      </div>
      {intro && <p className="mt-1 text-sm text-mute">{intro}</p>}
      <ul className="mt-3 space-y-2">
        {features.map(({ name, about, ready = true }) => (
          <li key={name}>
            {name}
            {!ready && <span className="text-mute"> (not built yet)</span>}
            <span className="block text-sm text-mute">{about}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 space-y-4">{current ? <p className="text-cyan">This is your plan</p> : children}</div>
    </section>
  )
}

/** Both plans, with a button for each that can be picked. */
export function PlanCards(): React.JSX.Element {
  const access = usePlan((state) => state.access)
  const { state, busy, choose } = useAccount()
  const [billing, setBilling] = useState<Billing>(state?.choice?.billing ?? 'monthly')
  const { charging, decided, mayPick, until } = access
  const signedIn = state !== null && state.email !== null
  // Someone who just signed in has to pick, even if this computer was on a plan before.
  const current = charging || access.decided ? access.plan : state?.mustChoose ? null : (state?.choice?.plan ?? null)
  const waits = busy !== null
  const price = billing === 'annual' ? `${priceText(PRICES.annual)} a year` : `${priceText(PRICES.monthly)} a month`

  return (
    <div className="space-y-4">
      {decided === 'granted' && (
        <p role="status" className="text-cyan">You have JAY Professional for free{until === null ? '' : ` until ${day.format(until)}`}, from JAY’s administrator.</p>
      )}
      {decided === 'revoked' && <p role="status" className="text-amber">JAY’s administrator set this account to Community. Your work stays yours, and you can open, export and delete all of it.</p>}
      {decided === 'suspended' && <p role="status" className="text-amber">JAY’s administrator suspended this account. JAY works as Community, and nothing new goes to your cloud copy. Your work stays yours.</p>}
      {!charging && !decided && !mayPick && <p role="status">JAY’s administrator decides who has Professional at the moment.</p>}
      {mayPick && (
        <div className="rounded-xl border border-cyan/40 bg-cyan/10 p-4">
          <p className="font-medium">JAY Professional is free in this release</p>
          <p className="mt-1 text-mute">You see what it is meant to cost later. Nobody is charged now, and picking it isn’t a subscription. Before it ever costs money, JAY asks you first.</p>
        </div>
      )}
      <Card plan="community" price="Free" features={COMMUNITY} current={current === 'community'}>
        {!charging && !decided && (
          <Button disabled={waits} onClick={() => void choose({ plan: 'community', billing })}>
            Choose Community
          </Button>
        )}
      </Card>
      <Card plan="professional" price={mayPick ? `Free now, later ${price}` : price} intro="Everything in Community, and:" features={Object.values(PREMIUM)} current={current === 'professional'}>
        <Choices label={charging ? 'How to pay' : 'How you would pay later'} options={BILLING} value={billing} onChange={setBilling} />
        <p className="text-sm text-mute">
          A paid {billing === 'annual' ? 'year' : 'month'} starts the moment you subscribe. Starting today, it would run until {day.format(periodEnd(Date.now(), billing))}.
        </p>
        {mayPick && (
          <Button primary disabled={waits || !signedIn} onClick={() => void choose({ plan: 'professional', billing })}>
            Choose Professional, free for now
          </Button>
        )}
        {mayPick && !signedIn && <p className="text-sm text-mute">Sign in first. Professional belongs to an account.</p>}
      </Card>
    </div>
  )
}
