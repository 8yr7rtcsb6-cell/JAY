import { parseCommand } from '@shared/commands'
import { modelLabel, parseCloudModel } from '@shared/providers'
import type { AssistantEvent, AssistantRequest, ModelPrice, ProviderStatus, Settings } from '@shared/types'
import type { WorkspaceView } from '@shared/workspace'
import type { Recollection } from '../memory/recall'
import { chooseViewers, onlyPermitted, staysHere } from './pictures'
import { ProviderError, type ChatProvider, type QuestionSpend } from './providers/types'
import { attemptsFrom, rank, readNeed, type Candidate, type Need, type Task } from './smart'
import { planChange } from './planner'
import type { Skill } from './skills/types'
import { mayBeComputer, readComputerRequest } from '@shared/computerWords'
import type { ComputerDesk } from '../computer/desk'
import { planSteps } from '../computer/planner'
import { chooseReaders, withDocuments } from './documents'
import type { SkillsDesk } from '../skills/desk'
import { SkillError } from '../skills/error'
import { planSkill, readyToRun, valuesFromWords, type Usable } from '../skills/router'
import { fitOf, mayBeGap } from '@shared/skillWords'
import { Refusal } from '@shared/fields'

type Emit = (event: AssistantEvent) => void

/** One request while it is being answered. */
interface Run {
  requestId: string
  signal: AbortSignal
  emit: Emit
  status: ProviderStatus
  spend: QuestionSpend
}

export interface Assistant {
  send: (request: AssistantRequest, emit: Emit) => Promise<void>
  cancel: (requestId: string) => void
  cancelAll: () => void
}

interface Dependencies {
  provider: ChatProvider
  skills: Skill[]
  /** Built for every request, so new memories apply straight away. */
  systemPrompt: (model: string, message: { spoken: boolean; looking: boolean; reading: boolean; question: string; past?: string }) => string
  /** Earlier conversations and work that fit the question. Asked for local models only. */
  recall?: (question: string, conversation?: string) => Recollection | null
  /** Everything on the user's computer goes through here. It asks before it acts. */
  computer: Pick<ComputerDesk, 'propose' | 'known' | 'textOf'>
  /** Skills JAY made for itself. They run in the sandbox and nowhere else. */
  invented?: Pick<SkillsDesk, 'usable' | 'run'>
  settings: () => Pick<Settings, 'mode' | 'smart' | 'endpoint'>
  priceOf: (model: string) => ModelPrice | null
}

const KIND: Record<Task, string> = {
  coding: 'a coding question',
  reasoning: 'a reasoning question',
  writing: 'a writing task',
  everyday: 'an everyday question'
}
/** Turning words into exact places and sizes takes some thought. */
const BUILDING: Need = { task: 'reasoning', level: 2 }
/** Picking from a short list doesn't. */
const SORTING: Need = { task: 'everyday', level: 1 }

/**
 * Routes a message: `/name args` runs a skill on this machine, anything else
 * goes to the AI model. Every request ends in exactly one `done`, `error` or `aside`.
 */
export function createAssistant({ provider, skills, systemPrompt, recall, computer, invented, settings, priceOf }: Dependencies): Assistant {
  const running = new Map<string, AbortController>()

  /** Starts a skill, or asks for what it still needs. A skill that fails says so instead of ending the message with an error. */
  async function useSkill({ id, card }: Usable, values: Record<string, unknown>, { requestId, signal, emit }: Pick<Run, 'requestId' | 'signal' | 'emit'>): Promise<void> {
    emit({ requestId, type: 'start', source: 'skill', label: card.title })
    const ready = readyToRun(card, values)
    const known = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'number' || typeof value === 'boolean' ? value : String(value)]))
    if (!ready.ready) {
      emit({ requestId, type: 'token', text: `I use my skill “${card.title}” for this. ${card.inputs.some(({ type, required }) => type === 'file' && required) ? 'Pick the file' : 'Fill in what is missing'}, then start it.` })
      return emit({ requestId, type: 'offer', offer: { skill: id, title: card.title, values: known, problem: ready.problem, failed: false } })
    }
    try {
      const run = await invented?.run({ what: { skill: id }, inputs: ready.inputs }, signal)
      if (!run) return
      emit({ requestId, type: 'token', text: run.text || 'Done.' })
      emit({ requestId, type: 'made', run })
    } catch (error) {
      if (signal.aborted || !(error instanceof SkillError || error instanceof Refusal)) throw error
      emit({ requestId, type: 'token', text: `My skill “${card.title}” didn’t work.` })
      emit({ requestId, type: 'offer', offer: { skill: id, title: card.title, values: known, problem: error.message, failed: true } })
    }
  }

  async function runSkill(requestId: string, text: string, signal: AbortSignal, emit: Emit): Promise<boolean> {
    const command = parseCommand(text)
    if (!command) return false
    const skill = skills.find((entry) => entry.name === command.name)
    const own = skill ? undefined : invented?.usable().find(({ card }) => card.command === command.name)
    if (own) {
      await useSkill(own, valuesFromWords(own.card, command.args), { requestId, signal, emit })
      return true
    }
    if (!skill) {
      throw new ProviderError(
        'unknown-command',
        `There is no /${command.name} command. Type /help to see what is available.`
      )
    }
    emit({ requestId, type: 'start', source: 'skill', label: `/${skill.name}` })
    emit({ requestId, type: 'token', text: await skill.run(command.args) })
    return true
  }

  /** Which models to try, in order, and why the first one was picked. */
  function choose(
    { models, cloud, activeModel }: ProviderStatus,
    need: Need,
    kind = KIND[need.task]
  ): { models: string[]; note?: string } {
    if (!activeModel) return { models: [] }
    const { mode, smart } = settings()
    if (mode !== 'smart') return { models: [activeModel] }

    // The preferred local model goes first, because the order decides a tie.
    const local = models.toSorted((a, b) => Number(b === activeModel) - Number(a === activeModel))
    const candidates: Candidate[] = [
      ...local.map((id) => ({ id, price: null })),
      ...smart.authorised.filter((id) => cloud.includes(id)).map((id) => ({ id, price: priceOf(id) }))
    ]
    const ranked = rank(need, candidates)
    const isPinned = smart.pinned === activeModel
    const first = isPinned ? activeModel : (ranked[0] ?? activeModel)
    return {
      models: attemptsFrom(first, ranked, smart.fallback),
      ...(isPinned || candidates.length < 2 ? {} : { note: `Picked for ${kind}` })
    }
  }

  /** Runs one model after the other, as long as a limit is what stops them. */
  async function tryModels(
    { requestId, signal, emit, status }: Run,
    { models, note }: { models: string[]; note?: string },
    attempt: (model: string, onText: (text: string) => void) => Promise<void>
  ): Promise<void> {
    if (models.length === 0) {
      throw status.online
        ? new ProviderError('no-model', 'Ollama has no models installed.')
        : new ProviderError('offline', 'Ollama is not running.')
    }
    let limited: { name: string; error: ProviderError } | undefined
    for (const model of models) {
      const why = limited ? `A limit stopped ${limited.name}, so another model took over` : note
      emit({ requestId, type: 'start', source: 'model', label: modelLabel(model), ...(why ? { note: why } : {}) })
      let started = false
      try {
        await attempt(model, (text) => {
          started = true
          emit({ requestId, type: 'token', text })
        })
        return
      } catch (error) {
        // Only a limit hands over, and never halfway through a reply.
        if (started || signal.aborted || !(error instanceof ProviderError) || error.code !== 'limit') throw error
        limited ??= { name: parseCloudModel(model)?.provider.name ?? model, error }
      }
    }
    if (limited) throw limited.error
  }

  /** Plans a change to the 3D workspace. False when the message was about something else. */
  async function runBuild(run: Run, { requestId, turns }: AssistantRequest, view: WorkspaceView): Promise<boolean> {
    let isBuild = true
    const { signal, emit, spend, status } = run
    await tryModels(run, choose(status, BUILDING, 'building in 3D'), async (model, onText) => {
      const plan = await planChange({ provider, model, turns, view, signal, spend })
      if (plan.answer === 'build') emit({ requestId, type: 'build', commands: plan.commands })
      else if (plan.answer === 'unclear') onText(plan.question)
      else isBuild = false
    })
    return isBuild
  }

  /**
   * Something on the computer. Plain sentences are understood without a model. For the rest a model on
   * this computer picks from a fixed list, so names of apps and files never leave it.
   */
  async function runComputer(run: Run, turns: AssistantRequest['turns']): Promise<boolean> {
    const { requestId, signal, emit, status, spend } = run
    const messages = turns.flatMap(({ role, content }) => (role === 'user' ? [content] : []))
    const text = messages.at(-1) ?? ''
    const propose = async (steps: Parameters<ComputerDesk['propose']>[1], by: string, sure: boolean): Promise<boolean> => {
      const task = await computer.propose(requestId, steps, by, sure)
      if (!task) return false
      emit({ requestId, type: 'start', source: 'skill', label: 'Computer' })
      emit({ requestId, type: 'task', task })
      return true
    }
    const heard = readComputerRequest(text, new Date())
    if (heard && (await propose(heard.steps, 'You', heard.sure))) return true
    if (!mayBeComputer(text)) return false

    const local = status.models.filter((model) => staysHere(model, settings()))
    const model = local.find((entry) => entry === status.activeModel) ?? local[0]
    if (!model) return false
    emit({ requestId, type: 'start', source: 'model', label: modelLabel(model) })
    const ask = await planSteps({ provider, model, messages, known: computer.known(), now: new Date(), signal, spend })
    if (ask.answer === 'chat') return false
    if (ask.answer === 'do') return propose(ask.steps, `You, understood by ${modelLabel(model)}`, true)
    emit({ requestId, type: 'token', text: ask.question })
    return true
  }

  /** Uses one of JAY's own skills, or says that JAY has none for this. False when it is an ordinary message. */
  async function runInvented(run: Run, turns: AssistantRequest['turns']): Promise<boolean> {
    if (!invented) return false
    const { requestId, signal, emit, status, spend } = run
    const messages = turns.flatMap(({ role, content }) => (role === 'user' ? [content] : []))
    const text = messages.at(-1) ?? ''
    const fitting = invented.usable().filter(({ card }) => fitOf(text, card) >= 1)
    const mayGap = mayBeGap(text)
    if (fitting.length === 0 && !mayGap) return false
    let plan: Awaited<ReturnType<typeof planSkill>> = { answer: 'chat' }
    await tryModels(run, choose(status, SORTING, 'sorting this out'), async (model) => {
      plan = await planSkill({ provider, model, local: staysHere(model, settings()), messages, skills: fitting, mayGap, signal, spend })
    })
    // Set inside the function above, which the compiler doesn't follow.
    const decided = plan as Awaited<ReturnType<typeof planSkill>>
    if (decided.answer === 'use') await useSkill(decided.skill, decided.values, run)
    if (decided.answer === 'gap') {
      emit({ requestId, type: 'start', source: 'skill', label: 'Skills' })
      emit({ requestId, type: 'token', text: `I can’t do this yet. ${decided.missing}` })
      emit({ requestId, type: 'gap', gap: { request: text, missing: decided.missing } })
    }
    return decided.answer !== 'chat'
  }

  async function runModel(run: Run, { turns, viewer, conversation, spoken = false }: AssistantRequest): Promise<void> {
    const { requestId, emit, signal, status, spend } = run
    const question = turns.at(-1)?.content ?? ''
    const hasPictures = !!turns.at(-1)?.images?.length
    const hasDocuments = !!turns.at(-1)?.documents?.length
    if (hasPictures && status.vision.length === 0 && status.activeModel) {
      throw new ProviderError('failed', 'None of your models can look at pictures.')
    }
    const chosen =
      hasPictures && status.vision.length > 0
        ? { models: chooseViewers(viewer, status, settings()) }
        : hasDocuments
          ? { models: chooseReaders(viewer, status, settings()) }
          : choose(status, readNeed(turns))
    await tryModels(run, chosen, async (model, onText) => {
      const { turns: filled, notes } = await withDocuments(turns, model, { viewer, settings: settings(), textOf: computer.textOf })
      const shown = onlyPermitted(filled, model, { viewer, vision: status.vision, settings: settings() })
      const reading = turns.some(({ documents }) => documents?.length)
      if (notes.length > 0) emit({ requestId, type: 'note', text: notes.join('. ') })
      const looking = !!shown.at(-1)?.images
      const past = parseCloudModel(model) || looking || reading ? null : (recall?.(question, conversation) ?? null)
      if (past) emit({ requestId, type: 'recalled', items: past.items })
      const system = systemPrompt(model, { spoken, looking, reading, question, ...(past ? { past: past.text } : {}) })
      for await (const text of provider.stream({ model, system, turns: shown, signal, spend, ...(reading ? { roomy: true as const } : {}) })) onText(text)
    })
  }

  async function answer(request: AssistantRequest, signal: AbortSignal, emit: Emit): Promise<'done' | 'aside'> {
    const { requestId, turns, workspace, computer: isComputer, skills: maySkill } = request
    if (await runSkill(requestId, turns.at(-1)?.content ?? '', signal, emit)) return 'done'
    const status = await provider.status()
    if (signal.aborted) return 'done'
    const run: Run = { requestId, signal, emit, status, spend: { spent: 0 } }
    if (isComputer && (await runComputer(run, turns))) return 'done'
    if (workspace && (await runBuild(run, request, workspace))) return 'done'
    if (maySkill && (await runInvented(run, turns))) return 'done'
    // In Council Mode an ordinary question belongs to the council, which the interface starts.
    if ((workspace || isComputer || maySkill) && settings().mode === 'council') return 'aside'
    await runModel(run, request)
    return 'done'
  }

  return {
    async send(request, emit) {
      const { requestId } = request
      const controller = new AbortController()
      running.set(requestId, controller)
      try {
        emit({ requestId, type: await answer(request, controller.signal, emit) })
      } catch (error) {
        if (controller.signal.aborted) {
          emit({ requestId, type: 'done' })
          return
        }
        emit({
          requestId,
          type: 'error',
          code: error instanceof ProviderError ? error.code : 'failed',
          message: error instanceof Error ? error.message : 'Something went wrong.'
        })
      } finally {
        running.delete(requestId)
      }
    },
    cancel: (requestId) => running.get(requestId)?.abort(),
    cancelAll: () => running.forEach((controller) => controller.abort())
  }
}
