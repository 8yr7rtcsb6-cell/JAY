import { describe, expect, it } from 'vitest'
import type { AssistantEvent, Mode, ProviderStatus } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { planSchema, type WorkspaceView } from '@shared/workspace'
import { createAssistant } from '../src/main/assistant/assistant'
import { noComputer } from './noComputer'
import { ProviderError, type ChatRequest } from '../src/main/assistant/providers/types'

const PAID = 'openai::gpt-x'
const VIEW: WorkspaceView = {
  more: 0,
  objects: [{ ref: 'o1', name: 'Box 1', kind: 'box', size: [20, 20, 20], x: 0, z: 0, bottom: 0, selected: true }]
}
const GOOD = '{"answer":"build","commands":[{"do":"resize","what":["o1"],"height":50}]}'
const COMMANDS = [{ do: 'resize', what: ['o1'], height: 50 }]

async function plan(
  replies: (string | Error)[],
  { mode = 'eco', view = VIEW }: { mode?: Mode; view?: WorkspaceView } = {}
): Promise<{ events: AssistantEvent[]; requests: ChatRequest[] }> {
  const requests: ChatRequest[] = []
  const events: AssistantEvent[] = []
  const status: ProviderStatus = { online: true, models: ['m'], cloud: mode === 'smart' ? [PAID] : [], vision: [], activeModel: 'm' }
  const assistant = createAssistant({
    skills: [],
    computer: noComputer,
    systemPrompt: () => 'ordinary',
    priceOf: () => ({ input: 1, output: 9 }),
    settings: () => ({ ...DEFAULT_SETTINGS, mode, smart: { pinned: '', authorised: [PAID], fallback: 'local' } }),
    provider: {
      status: async () => status,
      pull: async function* () {},
      stream: async function* (request) {
        const reply = replies[requests.length] ?? 'nothing left'
        requests.push(request)
        if (reply instanceof Error) throw reply
        yield* reply.match(/[\s\S]{1,9}/g) ?? []
      }
    }
  })
  const picture = { role: 'user' as const, content: 'Look', images: ['cGljdHVyZQ=='] }
  const turns = [picture, { role: 'assistant' as const, content: 'I see.' }, { role: 'user' as const, content: 'make it 50 mm tall' }]
  await assistant.send({ requestId: 'r', turns, workspace: view }, (event) => events.push(event))
  return { events, requests }
}

describe('planning changes to the workspace', () => {
  it('sends checked commands, and never the model’s own text', async () => {
    const { events, requests } = await plan([GOOD])
    expect(events.map(({ type }) => type)).toEqual(['start', 'build', 'done'])
    expect(events[1]).toMatchObject({ commands: COMMANDS })
    expect(requests[0]).toMatchObject({ format: planSchema(VIEW), think: false })
    expect(requests[0]?.system).toContain('"ref":"o1"')
  })

  it('leaves pictures behind', async () => {
    const { requests } = await plan([GOOD])
    expect(JSON.stringify(requests)).not.toContain('cGljdHVyZQ')
  })

  it('reads JSON between other text', async () => {
    const { events } = await plan([`<think>{maybe}</think>Here you go:\n\`\`\`json\n${GOOD}\n\`\`\``])
    expect(events[1]).toMatchObject({ commands: COMMANDS })
  })

  it('asks for one correction and says what was wrong', async () => {
    const { events, requests } = await plan(['{"answer":"build","commands":[{"do":"delete","what":["o9"]}]}', GOOD])
    expect(events[1]).toMatchObject({ commands: COMMANDS })
    expect(requests[1]?.turns.at(-1)?.content).toContain('there is no "o9"')
    expect(requests[1]?.spend).toBe(requests[0]?.spend)
  })

  it.each(['require("child_process").exec("rm -rf /")', '{"answer":"build","commands":[{"do":"run","code":"alert(1)"}]}', '{"answer":"build","commands":[{"do":"create"', '[]', ''])(
    'gives up after two tries of “%s” and changes nothing',
    async (reply) => {
      const { events, requests } = await plan([reply, reply, GOOD])
      expect(requests).toHaveLength(2)
      expect(events.map(({ type }) => type)).toEqual(['start', 'error'])
      expect(events[1]).toMatchObject({ code: 'failed' })
    }
  )

  it('passes on a question', async () => {
    const { events } = await plan(['{"answer":"unclear","question":"Which one?"}'])
    expect(events.slice(1)).toMatchObject([{ type: 'token', text: 'Which one?' }, { type: 'done' }])
  })

  it('answers an ordinary question as usual, on the same budget', async () => {
    const { events, requests } = await plan(['{"answer":"chat"}', 'Hello'])
    expect(events.map(({ type }) => type)).toEqual(['start', 'start', 'token', 'done'])
    expect(requests[1]).toMatchObject({ system: 'ordinary' })
    expect(requests[1]?.spend).toBe(requests[0]?.spend)
  })

  it('hands an ordinary question to the council in Council Mode', async () => {
    const { events, requests } = await plan(['{"answer":"chat"}'], { mode: 'council' })
    expect(events.map(({ type }) => type)).toEqual(['start', 'aside'])
    expect(requests).toHaveLength(1)
  })

  it('doesn’t take chat for an answer after /build', async () => {
    const { events } = await plan(['{"answer":"chat"}', GOOD], { view: { ...VIEW, sure: true } })
    expect(events[1]).toMatchObject({ commands: COMMANDS })
  })

  it('lets a local model take over at a limit', async () => {
    const { events, requests } = await plan([new ProviderError('limit', 'Full'), GOOD], { mode: 'smart' })
    expect(requests.map(({ model }) => model)).toEqual([PAID, 'm'])
    expect(events.at(-2)).toMatchObject({ type: 'build' })
  })
})
