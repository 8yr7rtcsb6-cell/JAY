import { describe, expect, it } from 'vitest'
import {
  applyCouncilEvent,
  parseReview,
  repliesIn,
  standingOf,
  type CouncilEvent,
  type CouncilMember,
  type CouncilSession
} from '@shared/council'
import type { LimitFallback, MemoryEntry, ProviderStatus } from '@shared/types'
import { ProviderError, type ChatRequest } from '../src/main/assistant/providers/types'
import { estimateTokens } from '../src/main/assistant/tokens'
import { createCouncil, type Council } from '../src/main/council/council'
import { fitTexts } from '../src/main/council/material'
import { parseCouncilRequest, parseSettingsPatch } from '../src/main/ipc/validate'
import { parseCouncil } from '../src/main/services/collections'
import { paidShare, seatCouncil } from '../src/renderer/src/lib/council'

const CLAUDE = 'anthropic::claude-opus-5-6'
const GPT = 'openai::gpt-6'
const STATUS: ProviderStatus = {
  online: true,
  models: ['one', 'two', 'three'],
  cloud: [CLAUDE, GPT],
  vision: [],
  activeModel: 'one'
}
const MEMORY: MemoryEntry = { id: '1', text: 'Keeps bees', topic: 'other', createdAt: 1 }

const member = (role: CouncilMember['role'], model: string): CouncilMember => ({ role, model })
const TRIO = [member('research', 'one'), member('coding', 'two'), member('reasoning', 'three')]

type Kind = 'answer' | 'review' | 'comparison' | 'final'
const kindOf = ({ system }: ChatRequest): Kind => {
  if (system.startsWith('You are JAY')) return 'final'
  if (system.startsWith('You compare')) return 'comparison'
  return system.includes('Critique the answers') ? 'review' : 'answer'
}

interface Setup {
  members?: CouncilMember[]
  chair?: string
  status?: ProviderStatus
  share?: boolean
  fallback?: LimitFallback
  context?: string
  reply?: (request: ChatRequest, kind: Kind) => string | Promise<string>
}

function open({ members = TRIO, chair = 'one', status = STATUS, share = false, fallback = 'local', context, reply }: Setup = {}) {
  const requests: ChatRequest[] = []
  let busy = { local: 0, cloud: 0 }
  const most = { local: 0, cloud: 0 }
  const council: Council = createCouncil({
    provider: {
      status: async () => status,
      stream: async function* (request) {
        const place = request.model.includes('::') ? 'cloud' : 'local'
        requests.push(request)
        busy[place]++
        most[place] = Math.max(most[place], busy[place])
        try {
          await new Promise((resolve) => setTimeout(resolve, 2))
          const kind = kindOf(request)
          yield (await reply?.(request, kind)) ?? (kind === 'review' ? 'Fine.\nSCORE A: 6' : `${kind} by ${request.model}`)
        } finally {
          busy[place]--
        }
      }
    },
    memories: () => [MEMORY],
    shareMemories: () => share,
    fallback: () => fallback,
    priceOf: (model) => (model === CLAUDE ? { input: 4, output: 20 } : null),
    now: () => new Date(2026, 11, 25)
  })
  const request = { id: 'c', question: 'Why?', members, chair, ...(context ? { context } : {}) }
  let session: CouncilSession = { ...request, createdAt: 1, steps: {} }
  const events: CouncilEvent[] = []
  const emit = (event: CouncilEvent): void => {
    events.push(event)
    session = applyCouncilEvent(session, event)
  }
  return {
    council,
    requests,
    most,
    events,
    emit,
    session: () => session,
    run: () => council.run(request, emit),
    combine: () => council.combine(session, emit),
    of: (kind: Kind) => requests.filter((entry) => kindOf(entry) === kind)
  }
}
const contentOf = (request: ChatRequest | undefined): string => request?.turns[0]?.content ?? ''

describe('council', () => {
  it('answers, critiques, compares and then combines', async () => {
    const test = open()
    await test.run()
    expect(['answer', 'review', 'comparison', 'final'].map((kind) => test.of(kind as Kind).length)).toEqual([3, 3, 1, 1])
    expect(test.session().steps.final).toEqual({ status: 'done', content: 'final by one' })
    expect(test.events.filter(({ type }) => type === 'end')).toHaveLength(1)
    expect(test.events.at(-1)).toEqual({ councilId: 'c', type: 'end' })
    const final = contentOf(test.of('final')[0])
    for (const part of ['answer by one', 'answer by three', 'comparison by one', '<critique_by_B>']) expect(final).toContain(part)
  })

  it('keeps answers independent and critiques anonymous', async () => {
    const test = open()
    await test.run()
    for (const request of test.of('answer')) expect(contentOf(request)).toBe('Why?')
    const review = test.of('review').find(({ model }) => model === 'two')
    expect(contentOf(review)).toContain('<answer_A>')
    expect(contentOf(review)).toContain('<answer_C>')
    // Nobody grades their own work.
    expect(contentOf(review)).not.toContain('answer by two')
  })

  it('takes local models one at a time and cloud models together', async () => {
    const local = open()
    await local.run()
    expect(local.most.local).toBe(1)
    const cloud = open({ members: [member('research', CLAUDE), member('coding', GPT)], chair: CLAUDE })
    await cloud.run()
    expect(cloud.most.cloud).toBeGreaterThan(1)
  })

  it('goes on without a member that failed', async () => {
    const test = open({
      reply: ({ model }, kind) => {
        if (model === 'two') throw new Error('out of memory')
        return kind
      }
    })
    await test.run()
    expect(test.session().steps['answer:coding']).toMatchObject({ status: 'failed', error: 'out of memory' })
    expect(test.of('review')).toHaveLength(2)
    expect(test.session().steps.final?.status).toBe('done')
  })

  it('stops when there is nothing to compare', async () => {
    const test = open({ reply: ({ model }) => (model === 'one' ? 'ok' : '  ') })
    await test.run()
    expect(test.session().error).toContain('Only one member answered')
    expect(test.of('review')).toHaveLength(0)
    expect(test.session().steps['answer:coding']?.error).toContain('without writing anything')
  })

  it('can combine again without asking everyone again', async () => {
    let broken = true
    const test = open({
      reply: (_, kind) => {
        if (kind === 'final' && broken) throw new Error('crashed')
        return kind
      }
    })
    await test.run()
    expect(test.session().steps.final?.status).toBe('failed')
    broken = false
    const before = test.requests.length
    await test.combine()
    expect(test.requests.length).toBe(before + 1)
    expect(test.session().steps.final).toEqual({ status: 'done', content: 'final' })
  })

  it('stops everything, including members still in line', async () => {
    const test = open()
    const running = test.council.run({ id: 'c', question: 'Why?', members: TRIO, chair: 'one' }, (event) => {
      test.emit(event)
      if (event.type === 'token') test.council.cancel('c')
    })
    await running
    expect(test.requests).toHaveLength(1)
    expect(Object.values(test.session().steps).map((step) => step.status)).toEqual(['stopped'])
    expect(test.session().error).toBeUndefined()
  })

  const atLimit = ({ model }: ChatRequest, kind: Kind): string => {
    if (model === CLAUDE) throw new ProviderError('limit', 'Claude is limiting your requests.')
    return kind
  }
  const MIXED = [member('research', 'two'), member('coding', CLAUDE)]

  it('lets a local model step in at a limit, and asks the limited one only once', async () => {
    const test = open({ members: MIXED, chair: CLAUDE, reply: atLimit })
    await test.run()
    expect(test.session().steps['answer:coding']).toEqual({ status: 'done', content: 'answer', standIn: 'one' })
    expect(test.session().steps.final).toEqual({ status: 'done', content: 'final', standIn: 'one' })
    expect(test.requests.filter(({ model }) => model === CLAUDE)).toHaveLength(1)
    expect(test.requests.some(({ model }) => model === GPT)).toBe(false)
  })

  it('stops at a limit when nobody may step in', async () => {
    const test = open({ members: MIXED, fallback: 'none', reply: atLimit })
    await test.run()
    expect(test.session().steps['answer:coding']).toMatchObject({ status: 'failed', error: 'Claude is limiting your requests.' })
    expect(test.requests).toHaveLength(2)
  })

  it('never makes more replies than its fixed steps, also with every seat taken', async () => {
    const all = (['research', 'coding', 'engineering', 'creativity', 'reasoning'] as const).map((role) => member(role, 'one'))
    // Even members that beg for another round don't get one.
    const test = open({ members: all, reply: () => 'I need another round. Ask everyone again.' })
    await test.run()
    expect(test.requests).toHaveLength(repliesIn(5))
  })

  it('works on one question at a time', async () => {
    const test = open()
    const first = test.run()
    const events: CouncilEvent[] = []
    await test.council.run({ id: 'd', question: 'Me too?', members: TRIO, chair: 'one' }, (event) => events.push(event))
    expect(events).toEqual([{ councilId: 'd', type: 'end', error: expect.stringContaining('still busy') }])
    await first
    expect(test.requests).toHaveLength(8)
  })

  it('counts all replies to one question together', async () => {
    const test = open({ members: MIXED })
    await test.run()
    expect(new Set(test.requests.map(({ spend }) => spend)).size).toBe(1)
    expect(test.requests[0]?.spend).toBeDefined()
  })

  it('gets the conversation when asked from the chat', async () => {
    const test = open({ context: 'User: I use Rust' })
    await test.run()
    for (const kind of ['answer', 'review', 'final'] as const) expect(contentOf(test.of(kind)[0])).toContain('I use Rust')
  })

  it('estimates only what is paid', () => {
    const { council } = open()
    expect(council.estimate({ members: TRIO, chair: 'one' })).toBe(0)
    expect(council.estimate({ members: MIXED, chair: 'one' })).toBeCloseTo(0.0676, 3)
    expect(council.estimate({ members: [member('research', GPT), member('coding', 'one')], chair: 'one' })).toBeNull()
  })

  it('never replaces a model that is gone', async () => {
    const test = open({ members: [member('research', 'one'), member('coding', 'gone')] })
    await test.run()
    expect(test.session().error).toContain('gone is no longer available')
    expect(test.requests).toHaveLength(0)
  })

  it('keeps memories home when any member is paid, unless they are shared', async () => {
    const mixed = [member('research', 'one'), member('coding', CLAUDE)]
    const knows = async (setup: Setup): Promise<boolean> => {
      const test = open(setup)
      await test.run()
      return JSON.stringify(test.requests).includes('Keeps bees')
    }
    expect(await knows({})).toBe(true)
    expect(await knows({ members: mixed })).toBe(false)
    expect(await knows({ chair: CLAUDE })).toBe(false)
    expect(await knows({ members: mixed, share: true })).toBe(true)
  })
})

describe('scores', () => {
  it.each([
    ['SCORE B: 7', { B: 7 }],
    ['**SCORE B: 7/10**', { B: 7 }],
    ['- **Score B**: 7.5 / 10', { B: 7.5 }],
    ['`SCORE ANSWER C = 8`', { C: 8 }],
    ['SCORE A: 6\r\nSCORE B: 9', { A: 6, B: 9 }],
    ['SCORE B: 70', {}],
    ['I would score B: 7 for effort', {}]
  ])('reads %j', (line, scores) => {
    expect(parseReview(`Good.\n\n${line}`).scores).toEqual(scores)
  })

  it('takes the score lines out of the text', () => {
    expect(parseReview('### Answer B\n- Fine\n\nSCORE B: 7\nSCORE C: 4').text).toBe('### Answer B\n- Fine')
  })

  it('averages what the others gave and ignores a vote for yourself', () => {
    const review = (content: string) => ({ status: 'done' as const, content })
    const session: CouncilSession = {
      id: 'c', question: 'q', createdAt: 1, chair: 'one', members: TRIO,
      steps: {
        'review:research': review('SCORE A: 10\nSCORE B: 6'),
        'review:reasoning': review('SCORE A: 4\nSCORE B: 9')
      }
    }
    expect(standingOf(session, 0)).toEqual({ score: 4, votes: 1 })
    expect(standingOf(session, 1)).toEqual({ score: 7.5, votes: 2 })
    expect(standingOf(session, 2)).toBeNull()
  })
})

it('cuts only the long texts to fit', () => {
  const [short = '', long = '', longer = ''] = fitTexts(['a'.repeat(30), 'b'.repeat(3_000), 'c'.repeat(9_000)], 410)
  expect(short).toBe('a'.repeat(30))
  expect(long).toContain('left out')
  expect(estimateTokens(long + longer)).toBeLessThan(450)
  expect(fitTexts(['a', 'b'], 100)).toEqual(['a', 'b'])
})

describe('seats', () => {
  it('starts with local models only', () => {
    const { members, chair } = seatCouncil({ seats: {}, chair: '' }, { ...STATUS, activeModel: CLAUDE })
    expect(members.map(({ role }) => role)).toEqual(['research', 'engineering', 'reasoning'])
    expect(new Set(members.map(({ model }) => model))).toEqual(new Set(STATUS.models))
    expect(chair).toBe('one')
  })

  it('seats local models in place of paid ones in Eco Mode', () => {
    const { members, chair } = seatCouncil({ seats: { coding: CLAUDE }, chair: CLAUDE }, { ...STATUS, cloud: [] }, true)
    expect(members.map(({ role }) => role)).toContain('coding')
    expect([chair, ...members.map(({ model }) => model)].some((model) => model.includes('::'))).toBe(false)
  })

  it('keeps choices and never swaps in a paid model', () => {
    const setup = { seats: { research: '', coding: CLAUDE, reasoning: 'deleted', creativity: 'xai::gone' }, chair: CLAUDE }
    const seating = seatCouncil(setup, STATUS)
    expect(seating.members).toEqual([
      member('coding', CLAUDE),
      member('engineering', 'three'),
      member('reasoning', 'one')
    ])
    expect(paidShare(seating)).toEqual({ replies: 4, companies: ['Anthropic'] })
    expect(seatCouncil({ seats: {}, chair: '' }, { ...STATUS, models: [], activeModel: CLAUDE })).toEqual({ members: [], chair: '' })
  })
})

describe('council data', () => {
  const saved = { id: 'c', question: 'q', createdAt: 1, chair: 'one', members: TRIO, steps: {} }

  it('reads councils back and marks interrupted work as stopped', () => {
    const steps = { 'answer:research': { status: 'running', content: 'half' }, 'answer:creativity': { status: 'done', content: 'x' }, junk: 1 }
    expect(parseCouncil({ ...saved, steps })?.steps).toEqual({ 'answer:research': { status: 'stopped', content: 'half' } })
    expect(parseCouncil({ ...saved, members: [TRIO[0], TRIO[0]] })).toBeNull()
  })

  it('refuses requests that make no sense', () => {
    expect(parseCouncilRequest(saved)).toEqual({ id: 'c', question: 'q', chair: 'one', members: TRIO })
    for (const bad of [null, { ...saved, members: TRIO.slice(1, 2) }, { ...saved, question: ' ' }, { ...saved, question: 'x'.repeat(12_001) }, { ...saved, chair: '' }]) {
      expect(() => parseCouncilRequest(bad)).toThrow()
    }
    expect(parseSettingsPatch({ council: { seats: { coding: 'one', boss: 'x', research: 5 } } })).toEqual({ council: { seats: { coding: 'one' }, chair: '' } })
  })
})
