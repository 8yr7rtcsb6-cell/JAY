import { describe, expect, it } from 'vitest'
import type { AssistantEvent, ChatTurn, ProviderStatus } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { createAssistant } from '../src/main/assistant/assistant'
import { noComputer } from './noComputer'
import type { ChatProvider } from '../src/main/assistant/providers/types'
import { parseCommand } from '@shared/commands'
import type { Skill } from '../src/main/assistant/skills/types'

const echo: Skill = { name: 'echo', description: 'Echo', run: (args) => args }
const ECO = { computer: noComputer, settings: () => DEFAULT_SETTINGS, priceOf: () => null }
const ONLINE: ProviderStatus = { online: true, models: ['m'], cloud: [], vision: [], activeModel: 'm' }

function provider(status: ProviderStatus, stream?: ChatProvider['stream']): ChatProvider {
  return {
    status: async () => status,
    pull: async function* () {},
    stream:
      stream ??
      async function* () {
        yield 'Hel'
        yield 'lo'
      }
  }
}

async function run(chat: ChatProvider, content: string): Promise<AssistantEvent[]> {
  const events: AssistantEvent[] = []
  const turns: ChatTurn[] = [{ role: 'user', content }]
  await createAssistant({ provider: chat, skills: [echo], systemPrompt: () => 'system', ...ECO }).send(
    { requestId: 'r', turns },
    (event) => events.push(event)
  )
  return events
}

describe('assistant routing', () => {
  it('streams model replies', async () => {
    expect(await run(provider(ONLINE), 'hi')).toEqual([
      { requestId: 'r', type: 'start', source: 'model', label: 'm' },
      { requestId: 'r', type: 'token', text: 'Hel' },
      { requestId: 'r', type: 'token', text: 'lo' },
      { requestId: 'r', type: 'done' }
    ])
  })

  it('runs skills without a model', async () => {
    const offline = provider({ online: false, models: [], cloud: [], vision: [], activeModel: null })
    const events = await run(offline, '/echo one two')
    expect(events.map((event) => event.type)).toEqual(['start', 'token', 'done'])
    expect(events[1]).toMatchObject({ text: 'one two' })
  })

  it.each([
    ['offline', { online: false, models: [], cloud: [], vision: [], activeModel: null }],
    ['no-model', { online: true, models: [], cloud: [], vision: [], activeModel: null }]
  ])('reports %s', async (code, status) => {
    expect(await run(provider(status), 'hi')).toMatchObject([{ type: 'error', code }])
  })

  it('reports unknown commands', async () => {
    expect(await run(provider(ONLINE), '/nope')).toMatchObject([
      { type: 'error', code: 'unknown-command' }
    ])
  })

  it('ends a cancelled reply with done, not an error', async () => {
    const events: AssistantEvent[] = []
    const assistant = createAssistant({
      skills: [],
      systemPrompt: () => '',
      ...ECO,
      provider: provider(ONLINE, async function* ({ signal }) {
        yield 'partial'
        signal.throwIfAborted()
        yield 'never'
      })
    })
    await assistant.send({ requestId: 'r', turns: [{ role: 'user', content: 'hi' }] }, (event) => {
      events.push(event)
      if (event.type === 'token') assistant.cancel('r')
    })
    expect(events.map((event) => event.type)).toEqual(['start', 'token', 'done'])
  })
})

describe('parseCommand', () => {
  it('ignores paths and plain text', () => {
    expect(parseCommand('/usr/bin is missing')).toBeNull()
    expect(parseCommand('what is /help')).toBeNull()
    expect(parseCommand(' /Help ')).toEqual({ name: 'help', args: '' })
  })
})
