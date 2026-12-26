import { randomUUID } from 'node:crypto'
import { isCloudModel, modelLabel } from '@shared/providers'
import type { CouncilEvent, CouncilSeating } from '@shared/council'
import { isRecord, Refusal } from '@shared/fields'
import { cardSchema, readCard, readInputs, SKILL_LIMITS, STAGES, type Draft, type FoundPackage, type Invention, type InventRequest, type LockedPackage, type Skill, type SkillCard, type SkillVersion, type Stage, type StageId, type TestResult } from '@shared/skills'
import { readReply } from '../assistant/planner'
import { ProviderError, type ChatProvider, type QuestionSpend } from '../assistant/providers/types'
import type { Bundler } from './bundle'
import { noWeb, type Sandbox } from './client'
import { SkillError } from './error'
import type { Npm } from './npm'
import { ABILITIES, councilQuestion, DESIGN, designText, NEED, problemsIn, REPAIR, repairText, requestText, testsText, WRITE, WRITE_TESTS, writeText, type Library } from './prompts'

/** One attempt, and one correction. */
const ATTEMPTS = 2
/** After this many repairs JAY gives up and shows what it has. */
export const MOST_REPAIRS = SKILL_LIMITS.repairs
/** The steps are fixed, so it always ends. This holds even if someone adds a round by mistake. */
const MOST_REPLIES = SKILL_LIMITS.replies
const LOCAL_TOKENS = 4_096
const CLOUD_TOKENS = 12_000
const LONGEST_REPLY = 120_000
const TEST_SECONDS = 20
const FEWEST_TESTS = 2
const LIBRARIES = 3

/** Runs the council on one question and returns its final answer. */
export type AskCouncil = (id: string, question: string, seating: CouncilSeating, emit: (event: CouncilEvent) => void) => Promise<void>

interface Dependencies {
  provider: Pick<ChatProvider, 'stream' | 'status'>
  npm: Npm
  bundler: Bundler
  sandbox: Sandbox
  council: { run: AskCouncil; cancel: (id: string) => void }
  now: () => number
}

/** What an invention starts from. */
export interface Start {
  request: InventRequest
  before: SkillVersion | null
  /** Every skill there is, to find one that does it already. */
  skills: Skill[]
}
export interface Finished {
  invention: Invention
  /** The one file that gets installed. Null when it isn't ready. */
  bundle: string | null
}
export interface Watcher {
  changed: (invention: Invention) => void
  /** What the model has written so far in this step. */
  text: (text: string) => void
}
export interface Inventor {
  invent: (start: Start, watch: Watcher, signal: AbortSignal) => Promise<Finished>
  /** Tests code that is there already: changed by hand, or with newer packages. */
  check: (what: { request: string; skill: string | null; draft: Omit<Draft, 'lock' | 'results'>; lock: LockedPackage[] }, watch: Watcher, signal: AbortSignal) => Promise<Finished>
}

const waiting = (): Record<StageId, Stage> => Object.fromEntries(STAGES.map(({ id }) => [id, { state: 'waiting', detail: '' }])) as unknown as Record<StageId, Stage>

const NAME = String.raw`[ \t]*(?:\/\/|\/\*)[ \t]*(skill|tests?)\.js[^\n]*\n`
/** One block holds one file, or several under their names. Explanations in front of the code are dropped. */
function parts(block: string): { name: string | undefined; code: string }[] {
  const [first = '', ...named] = `${block}\n`.split(new RegExp(`^${NAME}`, 'm'))
  const rest = first.replace(/^(?:\s*[A-Z][^\n]*[.:][ \t]*\n)+/, '')
  const found = named.flatMap((entry, index) => (index % 2 === 0 ? [{ name: entry, code: named[index + 1] ?? '' }] : []))
  return found.length > 0 && !/export\s+default|\btest\(/.test(first) ? found : [{ name: undefined, code: rest }, ...found]
}

/** The files in a reply. Small models forget the names, so the content decides when there is none. */
export function filesIn(reply: string): { source?: string; tests?: string } {
  const answer = reply.replace(/^[\s\S]*<\/think>/, '')
  const blocks = [...answer.matchAll(/^[ \t]*```[a-z]*[^\n]*\n([\s\S]*?)^[ \t]*```/gm)].map(([, code = '']) => code.trim())
  // A reply that was cut off, or one without any fence.
  if (blocks.length === 0 && /export\s+default|\btest\(/.test(answer)) blocks.push(answer.replace(/^[\s\S]*?```[a-z]*[^\n]*\n/, '').trim())
  const files: { source?: string; tests?: string } = {}
  for (const { name, code: block } of blocks.flatMap(parts)) {
    const isTests = name ? name !== 'skill' : !/export\s+default/.test(block) && /\b(?:test|it)\(/.test(block)
    if (!isTests && !name && !/export\s+default/.test(block)) continue
    files[isTests ? 'tests' : 'source'] = `${block.trim()}\n`
  }
  return files
}

/** Packages the code really imports, so that nothing is fetched and approved for nothing. */
export const usedPackages = (code: string, packages: string[]): string[] =>
  packages.filter((name) => new RegExp(`(?:from|import|require\\()\\s*\\(?\\s*['"]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:/[^'"]*)?['"]`).test(code))

const failed = (results: TestResult[]): string => results.flatMap(({ name, ok }) => (ok ? [] : [name])).join('\n')
const STUCK = 'The last repair didn’t help: the same thing fails again. Look for a different cause. Work out by hand what the right result is, step by step, and see whether the code or the test is wrong.'

const ENDINGS = ['two', 'three', 'four', 'five', 'six', 'more', 'other', 'extra']
export function freeCommand(command: string, taken: string[]): string {
  if (!taken.includes(command)) return command
  return ENDINGS.map((ending) => `${command.slice(0, 25).replace(/-$/, '')}-${ending}`).find((entry) => !taken.includes(entry)) ?? command
}

const RATING = (entry: FoundPackage, words: string[]): number => {
  const name = `${entry.name} ${entry.about}`.toLowerCase()
  return words.filter((word) => name.includes(word)).length * 2 + Math.log10(entry.weekly + 1)
}

export function createInventor({ provider, npm, bundler, sandbox, council, now }: Dependencies): Inventor {
  /** Fetches packages, bundles, and runs every test in the sandbox. Problems come back as results, because they can be repaired. */
  async function verify(draft: Omit<Draft, 'lock' | 'results'>, lock: LockedPackage[], stage: (id: StageId, state: Stage['state'], detail: string) => void, signal: AbortSignal): Promise<Pick<Draft, 'lock' | 'results' | 'card'> & { bundle: string | null }> {
    const packages = usedPackages(`${draft.source}\n${draft.tests}`, draft.card.packages)
    const card = { ...draft.card, packages }
    const failed = (name: string, error: unknown): { results: TestResult[] } => {
      signal.throwIfAborted()
      if (!(error instanceof SkillError)) throw error
      return { results: [{ name, ok: false, error: error.message, by: 'jay' }] }
    }
    stage('install', 'running', packages.length > 0 ? packages.join(', ') : '')
    let installed: Awaited<ReturnType<Npm['resolve']>>
    try {
      installed = await npm.resolve(packages, signal, lock)
    } catch (error) {
      stage('install', 'failed', error instanceof SkillError ? error.message : '')
      return { card, lock: [], bundle: null, ...failed('Its packages can be used', error) }
    }
    const count = installed.lock.length
    stage('install', count > 0 ? 'done' : 'skipped', count > 0 ? `${count} ${count === 1 ? 'package' : 'packages'}, fingerprints checked, no install scripts run` : 'It needs none')
    stage('test', 'running', '')
    let bundles: Awaited<ReturnType<Bundler['bundle']>>
    try {
      bundles = await bundler.bundle({ source: draft.source, tests: draft.tests, packages, installed: installed.packages })
    } catch (error) {
      stage('test', 'failed', 'The code can’t be put together')
      return { card, lock: installed.lock, bundle: null, ...failed('The code can be put together', error) }
    }
    signal.throwIfAborted()
    const results: TestResult[] = []
    const tested = await sandbox({ mode: 'tests', code: bundles.tests, input: {}, files: {}, saved: null, seconds: TEST_SECONDS }, noWeb, signal)
    signal.throwIfAborted()
    const own = tested.ok && 'results' in tested ? tested.results : []
    results.push(tested.ok ? { name: 'The code starts in the sandbox', ok: true, by: 'jay' } : { name: 'The code starts in the sandbox', ok: false, error: tested.error, by: 'jay' })
    if (tested.ok) {
      results.push({ name: `It has at least ${FEWEST_TESTS} tests`, ok: own.length >= FEWEST_TESTS, by: 'jay', ...(own.length >= FEWEST_TESTS ? {} : { error: `tests.js has ${own.length} tests. Write at least ${FEWEST_TESTS} with test('name', async () => { ... })` }) })
      results.push(...own.map((entry) => ({ ...entry, by: 'skill' as const })))
    }
    // Without a single test that passes, another run would only cost time. With a website or a file there is nothing honest to run it on, so that is left to the user.
    if (own.some(({ ok }) => ok) && card.sites.length === 0 && !card.inputs.some(({ type, required }) => type === 'file' && required)) {
      const name = 'It works with its own example'
      try {
        const input = readInputs(card, Object.fromEntries(card.inputs.filter(({ type }) => type !== 'file').map((entry) => [entry.name, entry.example ?? entry.choices?.[0]])))
        const done = await sandbox({ mode: 'run', code: bundles.skill, input, files: {}, saved: null, seconds: TEST_SECONDS }, noWeb, signal)
        signal.throwIfAborted()
        results.push(done.ok ? { name, ok: true, by: 'jay' } : { name, ok: false, error: `With ${JSON.stringify(input).slice(0, 200)}: ${done.error}`, by: 'jay' })
      } catch (error) {
        if (!(error instanceof Refusal)) throw error
        // The card has no example for something it needs. The skill's own tests still count.
      }
    }
    const good = results.filter(({ ok }) => ok).length
    stage('test', good === results.length ? 'done' : 'failed', `${good} of ${results.length} passed`)
    return { card, lock: installed.lock, results, bundle: good === results.length ? bundles.skill : null }
  }

  /** Keeps one invention up to date for whoever watches. */
  function track(first: Omit<Invention, 'id' | 'at' | 'state' | 'stages' | 'missing' | 'found' | 'repairs' | 'draft' | 'problem' | 'existing'>, watch: Watcher) {
    let invention: Invention = { id: randomUUID(), at: now(), state: 'working', stages: waiting(), missing: '', found: [], repairs: 0, draft: null, problem: null, existing: null, ...first }
    const change = (patch: Partial<Invention>): Invention => {
      invention = { ...invention, ...patch }
      watch.changed(invention)
      return invention
    }
    const stage = (id: StageId, state: Stage['state'], detail: string): void => void change({ stages: { ...invention.stages, [id]: { state, detail } } })
    /** However it ends, nothing stays marked as running. */
    const end = (error: unknown, signal: AbortSignal): Finished => {
      const stopped = signal.aborted
      const known = error instanceof SkillError || error instanceof ProviderError || error instanceof Refusal
      if (!stopped && !known) console.warn('[jay] A skill could not be built', error instanceof Error ? error.message : error)
      const stages = Object.fromEntries(Object.entries(invention.stages).map(([id, entry]) => [id, entry.state === 'running' ? { state: 'failed', detail: stopped ? 'Stopped' : entry.detail } : entry])) as Record<StageId, Stage>
      return { invention: change({ stages, state: stopped ? 'stopped' : 'failed', problem: stopped ? null : known ? error.message : 'Something went wrong while building this skill. Try again.' }), bundle: null }
    }
    change({})
    return { change, stage, end, now: () => invention }
  }

  return {
    async invent({ request, before, skills }, watch, signal) {
      const { model, request: words } = request
      const job = track({ request: words, skill: request.skill }, watch)
      const { change, stage } = job
      const spend: QuestionSpend = { spent: 0 }
      let repliesLeft = MOST_REPLIES
      const isCloud = isCloudModel(model)

      const ask = async (system: string, turns: string[], format?: object): Promise<string> => {
        if (repliesLeft-- <= 0) throw new SkillError('This took more attempts than allowed, so JAY stopped.')
        let reply = ''
        watch.text('')
        const limits = { maxTokens: isCloud ? CLOUD_TOKENS : LOCAL_TOKENS, ...(isCloud ? {} : { think: false as const, ...(format ? { format } : {}) }) }
        const messages = turns.map((content, index) => ({ role: index % 2 === 0 ? ('user' as const) : ('assistant' as const), content }))
        for await (const text of provider.stream({ model, system, turns: messages, signal, spend, roomy: true, ...limits })) {
          reply += text
          watch.text(reply)
          if (reply.length > LONGEST_REPLY) break
        }
        signal.throwIfAborted()
        return reply
      }
      /** Asks for data, and once more with what was wrong about it. */
      const askFor = async <T>(system: string, question: string, format: object, read: (value: unknown) => T): Promise<T> => {
        const turns = [question]
        let problem = ''
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
          const reply = await ask(system, turns, format)
          try {
            return read(readReply(reply))
          } catch (error) {
            if (!(error instanceof Refusal)) throw error
            problem = error.message
            turns.push(reply.slice(0, 4000) || '{}', `That can’t be used. ${problem}. Answer again with the whole corrected JSON object only.`)
          }
        }
        throw new SkillError(`${modelLabel(model)} didn’t give JAY a design it can use. ${problem}. Say it in simpler words, or try a larger model.`)
      }

      try {
        const { models, cloud, online } = await provider.status()
        if (![...models, ...cloud].includes(model)) throw new SkillError(!online && !isCloud ? 'Ollama isn’t running. Start it, then try again.' : `${modelLabel(model)} can’t be used right now. Choose another model.`)

        // 1. What is missing?
        stage('need', 'running', before ? `A change to ${before.card.title}` : '')
        const installed = skills.flatMap((skill) => { const version = skill.versions.find(({ n }) => n === skill.current); return version && skill.id !== request.skill ? [{ id: skill.id, card: version.card }] : [] })
        const need = await askFor(NEED, [requestText(words, before), installed.length > 0 && `Skills JAY has:\n${installed.map(({ card }, index) => `${ABILITIES.length + index + 1}. ${card.title}: ${card.about}`).join('\n')}`].filter(Boolean).join('\n\n'), {
          type: 'object', additionalProperties: false, required: ['analysis', 'answer', 'have', 'missing', 'search'],
          properties: { analysis: { type: 'string' }, answer: { type: 'string', enum: before || request.anyway ? ['new'] : ['new', 'have', 'cannot'] }, have: { type: 'integer', minimum: 0, maximum: ABILITIES.length + installed.length }, missing: { type: 'string' }, search: { type: 'array', maxItems: 3, items: { type: 'string' } } }
        }, (value) => {
          if (!isRecord(value)) throw new Refusal('The answer has to be an object')
          const place = typeof value['have'] === 'number' ? value['have'] : 0
          const skill = installed[place - 1 - ABILITIES.length]
          const how = skill?.card.about ?? ABILITIES[place - 1]
          const said = before || request.anyway ? 'new' : (['new', 'have', 'cannot'] as const).find((entry) => entry === value['answer'])
          if (!said) throw new Refusal('"answer" has to be new, have or cannot')
          // Small models like to say that JAY can do it already. That counts only if they can show where.
          const answer = said === 'have' && !how ? 'new' : said
          const line = (name: string): string => (typeof value[name] === 'string' ? value[name].replace(/\s+/g, ' ').trim().slice(0, 300) : '')
          const search = Array.isArray(value['search']) ? value['search'].filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.replace(/[^\p{L}\p{N} .-]+/gu, ' ').trim().slice(0, 60)).filter(Boolean).slice(0, 3) : []
          return { answer, missing: line('missing') || line('analysis'), existing: { skill: skill?.id ?? null, name: skill?.card.title ?? '', how: how ?? '' }, search }
        })
        if (need.answer === 'have') {
          stage('need', 'done', 'JAY can do this already')
          return { invention: change({ state: 'known', existing: need.existing }), bundle: null }
        }
        if (need.answer === 'cannot') {
          stage('need', 'failed', need.missing)
          return { invention: change({ state: 'failed', missing: need.missing, problem: `A skill can’t do this. ${need.missing}` }), bundle: null }
        }
        change({ missing: need.missing })
        stage('need', 'done', need.missing)

        // 2. Is there something to build on?
        const libraries: Library[] = []
        const kept = (before?.lock ?? []).filter(({ direct }) => direct).map(({ name, version, licence }): FoundPackage => ({ name, version, licence, weekly: 0, about: 'Already used by this skill', refused: null }))
        if (!request.packages || need.search.length === 0) stage('look', kept.length > 0 ? 'done' : 'skipped', kept.length > 0 ? `Keeps ${kept.map(({ name }) => name).join(', ')}` : need.search.length === 0 ? 'Plain JavaScript is enough' : 'You left packages out')
        else {
          stage('look', 'running', `Searching npm for ${need.search.map((entry) => `“${entry}”`).join(', ')}`)
          try {
            const words = [...new Set(need.search.flatMap((entry) => entry.toLowerCase().split(/\s+/)).filter((word) => word.length > 1))]
            const all = (await Promise.all(need.search.map((entry) => npm.search(entry, signal)))).flat()
            const found = [...new Map(all.map((entry) => [entry.name, entry])).values()].sort((a, b) => Number(a.refused !== null) - Number(b.refused !== null) || RATING(b, words) - RATING(a, words)).slice(0, 8)
            change({ found })
            stage('look', 'running', `Reading about ${found.filter(({ refused }) => !refused).slice(0, LIBRARIES).map(({ name }) => name).join(', ')}`)
            for (const about of found.filter(({ refused }) => !refused).slice(0, LIBRARIES)) {
              try {
                libraries.push({ about, readme: await npm.readme(about.name, signal) })
              } catch (error) {
                signal.throwIfAborted()
                if (!(error instanceof SkillError)) throw error
                change({ found: job.now().found.map((entry) => (entry.name === about.name ? { ...entry, refused: error.message } : entry)) })
              }
            }
            stage('look', 'done', libraries.length === 0 ? 'Nothing suitable, so JAY writes it all' : `${libraries.length} to choose from: ${libraries.map(({ about }) => about.name).join(', ')}`)
          } catch (error) {
            signal.throwIfAborted()
            if (!(error instanceof SkillError)) throw error
            // It can still be built without any.
            stage('look', 'failed', error.message)
          }
        }
        for (const about of kept) if (!libraries.some((entry) => entry.about.name === about.name)) libraries.push({ about, readme: await npm.readme(about.name, signal).catch(() => '') })
        signal.throwIfAborted()

        // 3. What should it look like?
        stage('design', 'running', '')
        let advice = ''
        let councilNote = ''
        if (request.council) {
          const id = randomUUID()
          let replies = 0
          let problem = ''
          const total = request.council.members.length * 2 + 2
          stage('design', 'running', 'The council is thinking about it')
          const stop = (): void => council.cancel(id)
          signal.addEventListener('abort', stop)
          await council.run(id, councilQuestion(words, need.missing, before), request.council, (event) => {
            if (event.type === 'start' && event.step === 'final') advice = ''
            if (event.type === 'token' && event.step === 'final') watch.text((advice += event.text))
            if (event.type === 'finish') stage('design', 'running', `The council is thinking about it, ${++replies} of ${total} replies in`)
            if (event.type === 'end' && event.error) problem = event.error
          }).finally(() => signal.removeEventListener('abort', stop))
          signal.throwIfAborted()
          councilNote = advice ? ', with advice from the council' : `, without the council: ${problem || 'it gave no answer'}`
          stage('design', 'running', '')
        }
        const taken = installed.map(({ card }) => card.command)
        const names = libraries.map(({ about }) => about.name)
        let card = await askFor(DESIGN, designText({ request: words, missing: need.missing, libraries, advice, before, taken }), cardSchema(names), (value): SkillCard => {
          const read = readCard(value)
          const strange = read.packages.find((name) => !names.includes(name))
          if (strange) throw new Refusal(`"${strange}" isn’t on the list of found packages, so leave it out`)
          // A skill keeps its command, or people would have to learn it anew.
          return { ...read, command: before?.card.command ?? freeCommand(read.command, taken) }
        })
        stage('design', 'done', `${card.title}${councilNote}`)

        // 4. Code and tests.
        stage('write', 'running', 'The skill')
        const write = async (system: string, question: string, which: 'source' | 'tests'): Promise<string> => {
          const turns = [question]
          for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
            const reply = await ask(system, turns)
            const code = filesIn(reply)[which]
            if (code && code.length <= SKILL_LIMITS.source) return code
            turns.push(reply.slice(0, 2000) || '-', `There is no complete ${which === 'source' ? 'skill.js with "export default async function run(input, jay)"' : 'tests.js with test(...)'} in that. Answer with the complete file in one \`\`\`js block.`)
          }
          throw new SkillError(`${modelLabel(model)} didn’t write code JAY can use. Try a larger model, one made for code if you have it.`)
        }
        const by = modelLabel(model)
        let source = await write(WRITE, writeText({ request: words, card, libraries, advice, before }), 'source')
        change({ draft: { card, source, tests: '', lock: [], results: [], by } })
        stage('write', 'running', 'Its tests')
        let tests = await write(WRITE_TESTS, testsText({ request: words, card, source, before }), 'tests')
        change({ draft: { card, source, tests, lock: [], results: [], by } })
        stage('write', 'done', `${source.split('\n').length - 1} lines, and ${tests.split('\n').length - 1} of tests`)

        // 5. Test, repair, test again.
        const offered = card.packages
        let lastFailing = ''
        for (let repairs = 0; ; repairs++) {
          const { bundle, ...checked } = await verify({ card: { ...card, packages: offered }, source, tests, by }, before?.lock ?? [], stage, signal)
          card = checked.card
          change({ draft: { ...checked, source, tests, by }, repairs })
          if (bundle !== null) return { invention: change({ state: 'ready' }), bundle }
          if (repairs === MOST_REPAIRS) throw new SkillError(`JAY repaired it ${MOST_REPAIRS} times and it still doesn’t pass its tests. You can change the code yourself, say what you want in other words, or use a stronger model.`)
          const failing = failed(checked.results)
          const stuck = failing === lastFailing
          lastFailing = failing
          stage('write', 'running', `Repair ${repairs + 1} of at most ${MOST_REPAIRS}`)
          const reply = await ask(REPAIR, [repairText({ request: words, card, source, tests, problems: [problemsIn(checked.results), stuck && STUCK].filter(Boolean).join('\n\n') })])
          const fixed = filesIn(reply)
          if (fixed.source && fixed.source.length <= SKILL_LIMITS.source) source = fixed.source
          if (fixed.tests && fixed.tests.length <= SKILL_LIMITS.source) tests = fixed.tests
          stage('write', 'done', `${source.split('\n').length - 1} lines, and ${tests.split('\n').length - 1} of tests, repaired ${repairs + 1} ${repairs === 0 ? 'time' : 'times'}`)
        }
      } catch (error) {
        return job.end(error, signal)
      }
    },

    async check({ request, skill, draft, lock }, watch, signal) {
      const job = track({ request, skill }, watch)
      const { change, stage } = job
      try {
        for (const id of ['need', 'look', 'design', 'write'] as const) stage(id, 'skipped', id === 'write' ? 'The code is there already' : '')
        change({ draft: { ...draft, lock: [], results: [] } })
        const { bundle, ...checked } = await verify(draft, lock, stage, signal)
        change({ draft: { ...draft, ...checked } })
        if (bundle === null) throw new SkillError('This doesn’t pass its tests yet, so it can’t be installed.')
        return { invention: change({ state: 'ready' }), bundle }
      } catch (error) {
        return job.end(error, signal)
      }
    }
  }
}
