import { describe, expect, it } from 'vitest'
import { createPlan, PlanError, previewOf } from '../src/main/plan/plan'
import { DEFAULT_APP, type Standing } from '../src/shared/admin'
import { accessFor, LIMITS, periodEnd, PLAN_IDS, PREMIUM_IDS, PRICES, priceText, readChoice, type Access, type PlanId, type Subscription } from '../src/shared/plans'
import { COUNCIL_ROLES } from '../src/shared/council'
import { DEFAULT_PHYSICS, PHYSICS_LIMITS } from '../src/shared/physics'
import { seatCouncil } from '../src/renderer/src/lib/council'

const at = (text: string): number => Date.parse(text)
const START = at('2027-03-10T14:25:30Z')
const paid: Subscription = { plan: 'professional', billing: 'annual', startedAt: START, paidUntil: periodEnd(START, 'annual'), state: 'active' }
const DAY = 86_400_000
const standing = (change: Partial<Standing>, now = START): Standing => ({ role: null, team: null, access: null, given: null, until: null, suspended: false, settings: DEFAULT_APP, subscription: null, selling: null, at: now, ...change })

const FREE = { ...DEFAULT_APP, openProfessional: true }

describe('before payments have started', () => {
  it('opens nothing for a click, because plans cost money', () => {
    for (const picked of [null, 'maker', 'professional', 'enterprise'] as const) expect(accessFor({ now: START, picked, standing: standing({}) })).toMatchObject({ plan: 'community', mayPick: false })
    expect(DEFAULT_APP.openProfessional).toBe(false)
  })
})

describe('while the administrator lets people pick for free', () => {
  it('gives Community to someone without an online account, whatever the file says', () => {
    for (const picked of [null, 'professional', 'enterprise'] as const) expect(accessFor({ now: START, picked })).toMatchObject({ plan: 'community', mayPick: false, selling: null })
  })

  it('locks nothing for someone who didn’t pick yet', () => {
    const access = accessFor({ now: START, standing: standing({ settings: FREE }) })
    expect(Object.values(access.premium).every(Boolean)).toBe(true)
    expect(access).toMatchObject({ plan: 'professional', selling: null, limits: { councilSeats: COUNCIL_ROLES.length } })
  })

  it('gives each plan what it says, for nothing', () => {
    const of = (picked: PlanId): Access => accessFor({ now: START, picked, standing: standing({ settings: FREE }) })
    expect(of('community')).toMatchObject({ plan: 'community', limits: LIMITS.community, premium: { cad: false, machines: false, simulation: false } })
    expect(of('maker')).toMatchObject({ plan: 'maker', limits: LIMITS.maker, premium: { cad: true, simulation: true, council: false, machines: false } })
    expect(of('professional')).toMatchObject({ plan: 'professional', limits: LIMITS.professional, premium: { cad: true, council: true, machines: true }, subscription: null })
  })

  it('has four plans, each with everything of the one before', () => {
    expect(PLAN_IDS).toEqual(['community', 'maker', 'professional', 'enterprise'])
    for (const [index, plan] of PLAN_IDS.entries()) {
      const { premium, limits } = accessFor({ now: START, standing: standing({ access: 'granted', given: plan, selling: 'live' }) })
      const before = PLAN_IDS[index - 1]
      if (before) {
        const less = accessFor({ now: START, standing: standing({ access: 'granted', given: before, selling: 'live' }) })
        for (const id of PREMIUM_IDS) expect(premium[id] || !less.premium[id]).toBe(true)
        expect(limits.simulationSeconds).toBeGreaterThan(less.limits.simulationSeconds)
        expect(limits.councilSeats).toBeGreaterThanOrEqual(less.limits.councilSeats)
      }
      expect(limits.simulationSeconds).toBeLessThanOrEqual(PHYSICS_LIMITS.seconds.max)
    }
  })

  it('reads only plans there are', () => {
    expect(readChoice({ plan: 'ultimate', billing: 'annual', at: 1 })).toBeNull()
    expect(readChoice({ plan: 'maker', billing: 'annual', at: 1 })).toMatchObject({ plan: 'maker' })
  })
})

describe('once plans cost money', () => {
  const at = (now: number, change: Partial<Subscription> = {}): Access => accessFor({ now, picked: 'professional', standing: standing({ subscription: { ...paid, ...change }, selling: 'live' }, now) })

  it('never takes an old pick for a payment', () => {
    expect(accessFor({ now: START, picked: 'professional', standing: standing({ selling: 'live' }) })).toMatchObject({ plan: 'community', mayPick: false, premium: { cad: false } })
  })

  it('opens a plan only during a paid period, with a few days for a renewal to arrive', () => {
    const open = (now: number, state: Subscription['state']): PlanId => at(now, { state }).plan
    expect([START - 1, START, paid.paidUntil + 3 * DAY - 1, paid.paidUntil + 3 * DAY].map((now) => open(now, 'active'))).toEqual(['community', 'professional', 'professional', 'community'])
    for (const state of ['ending', 'unpaid'] as const) expect([paid.paidUntil - 1, paid.paidUntil].map((now) => open(now, state))).toEqual(['professional', 'community'])
    expect(at(START, { plan: 'maker' })).toMatchObject({ plan: 'maker', limits: LIMITS.maker })
  })

  it('changes nothing for others while the owner tries it out', () => {
    expect(accessFor({ now: START, picked: 'professional', standing: standing({ selling: 'test', settings: FREE }) })).toMatchObject({ plan: 'professional', mayPick: true, selling: 'test' })
  })

  it('refuses with a message for the user, and notices a period that ends while JAY runs', () => {
    let now = START
    const plan = createPlan({ now: () => now, standing: () => standing({ subscription: { ...paid, state: 'ending' }, selling: 'live' }) })
    for (const id of PREMIUM_IDS) expect(() => plan.require(id)).not.toThrow()
    now = paid.paidUntil
    for (const id of PREMIUM_IDS) expect(() => plan.require(id)).toThrow(PlanError)
    expect(() => plan.requireSeats(3)).not.toThrow()
    expect(() => plan.requireSeats(4)).toThrow(/JAY Professional \(Advanced AI Council\)/)
    expect(() => plan.require('cad')).toThrow(/JAY Maker/)
  })

  it('has a preview that is off unless a developer asks for it', () => {
    const access = (wanted?: string): Access => createPlan({ now: () => START, ...previewOf(wanted, START) }).access()
    expect(access().selling).toBeNull()
    expect(access('anything').selling).toBeNull()
    expect(access('community')).toMatchObject({ selling: 'live', premium: { machines: false } })
    expect(access('maker').plan).toBe('maker')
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
    expect([PRICES.maker.monthly, PRICES.maker.annual, PRICES.professional.monthly, PRICES.professional.annual].map(priceText)).toEqual(['£4.99', '£49.99', '£9.99', '£99.99'])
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
