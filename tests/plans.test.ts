import { describe, expect, it } from 'vitest'
import { createPlan, PlanError, previewOf } from '../src/main/plan/plan'
import { accessFor, CHARGING, LIMITS, periodEnd, PREMIUM_IDS, PRICES, priceText, type Subscription } from '../src/shared/plans'
import { COUNCIL_ROLES } from '../src/shared/council'
import { DEFAULT_PHYSICS, PHYSICS_LIMITS } from '../src/shared/physics'
import { seatCouncil } from '../src/renderer/src/lib/council'

const at = (text: string): number => Date.parse(text)
const START = at('2027-03-10T14:25:30Z')
const paid: Subscription = { billing: 'annual', startedAt: START, paidUntil: periodEnd(START, 'annual') }

describe('this release', () => {
  it('charges nobody and locks nothing', () => {
    expect(CHARGING).toBe(false)
    const access = accessFor(null, START)
    expect(Object.values(access.premium).every(Boolean)).toBe(true)
    expect(access.limits).toEqual({ councilSeats: COUNCIL_ROLES.length, simulationSeconds: PHYSICS_LIMITS.seconds.max })
  })
})

describe('the plan someone picks in a free release', () => {
  it('gives Community its features, and Professional all of them for nothing', () => {
    expect(accessFor(null, START, false, 'community')).toMatchObject({ plan: 'community', limits: LIMITS.community, premium: { cad: false, machines: false } })
    expect(accessFor(null, START, false, 'professional')).toMatchObject({ plan: 'professional', limits: LIMITS.professional, subscription: null })
  })

  it('never counts as paying once plans cost money', () => {
    expect(accessFor(null, START, true, 'professional')).toMatchObject({ plan: 'community', premium: { cad: false } })
  })
})

describe('once plans count', () => {
  it('opens Professional only during a paid period', () => {
    const open = (now: number): boolean => accessFor(paid, now, true).premium.cad
    expect([START - 1, START, paid.paidUntil - 1, paid.paidUntil].map(open)).toEqual([false, true, true, false])
    expect(accessFor(paid, paid.paidUntil, true)).toMatchObject({ plan: 'community', subscription: null, limits: LIMITS.community })
  })

  it('refuses with a message for the user, and notices a period that ends while JAY runs', () => {
    let now = START
    const plan = createPlan({ subscription: () => paid, now: () => now, charging: true })
    for (const id of PREMIUM_IDS) expect(() => plan.require(id)).not.toThrow()
    now = paid.paidUntil
    for (const id of PREMIUM_IDS) expect(() => plan.require(id)).toThrow(PlanError)
    expect(() => plan.requireSeats(3)).not.toThrow()
    expect(() => plan.requireSeats(4)).toThrow(/Advanced AI Council/)
  })

  it('has a preview that is off unless a developer asks for it', () => {
    const access = (wanted?: string): ReturnType<typeof accessFor> => createPlan({ now: () => START, ...previewOf(wanted, START) }).access()
    expect(access().charging).toBe(false)
    expect(access('anything').charging).toBe(false)
    expect(access('community').premium.machines).toBe(false)
    expect(access('professional').plan).toBe('professional')
  })

  it('keeps ordinary use inside Community', () => {
    expect(DEFAULT_PHYSICS.settings.seconds).toBeLessThanOrEqual(LIMITS.community.simulationSeconds)
    const provider = { online: true, models: ['a', 'b'], cloud: [], activeModel: 'a' } as unknown as Parameters<typeof seatCouncil>[1]
    expect(seatCouncil({ seats: {}, chair: '' }, provider).members).toHaveLength(LIMITS.community.councilSeats)
    const everyone = { seats: Object.fromEntries(COUNCIL_ROLES.map(({ id }) => [id, 'a'])), chair: 'a' }
    expect(seatCouncil(everyone, provider, false, 3).members).toHaveLength(3)
    expect(seatCouncil(everyone, provider).members).toHaveLength(5)
  })
})

describe('prices and periods', () => {
  it('costs what was decided', () => {
    expect(priceText(PRICES.monthly)).toBe('£9.99')
    expect(priceText(PRICES.annual)).toBe('£99.99')
  })

  it('runs from the very moment someone subscribes', () => {
    expect(periodEnd(START, 'annual')).toBe(at('2028-03-10T14:25:30Z'))
    expect(periodEnd(START, 'monthly')).toBe(at('2027-04-10T14:25:30Z'))
  })

  it('handles short months and leap years without drifting', () => {
    const last = at('2027-01-31T09:00:00Z')
    expect([1, 2, 3, 13].map((months) => new Date(periodEnd(last, 'monthly', months)).toISOString().slice(0, 10))).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29'])
    const leap = at('2028-02-29T00:00:00Z')
    expect([1, 4].map((years) => new Date(periodEnd(leap, 'annual', years)).toISOString().slice(0, 10))).toEqual(['2029-02-28', '2032-02-29'])
  })
})
