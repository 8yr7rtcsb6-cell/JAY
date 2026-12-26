import { randomBytes, randomUUID } from 'node:crypto'
import sync from '@jitl/quickjs-wasmfile-release-sync'
import { newQuickJSWASMModuleFromVariant, type QuickJSHandle, type QuickJSWASMModule } from 'quickjs-emscripten-core'
import { isRecord } from '@shared/fields'
import { SKILL_LIMITS, type InputValue } from '@shared/skills'
import { PRELUDE } from './prelude'

/**
 * Runs the code of a skill in QuickJS, a JavaScript engine compiled to WebAssembly. It has its own memory and
 * nothing of ours in it: no Node, no files, no network, no window. The only ways out are the functions made here.
 */

export interface SandboxJob {
  mode: 'run' | 'tests'
  code: string
  input: Record<string, InputValue>
  files: Record<string, { name: string; bytes: Uint8Array }>
  saved: unknown
  seconds: number
}
export interface WebRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: Uint8Array | null
}
export interface WebAnswer {
  status: number
  type: string
  body: Uint8Array
}
export type SandboxResult =
  | { ok: true; text: string; files: { name: string; bytes: Uint8Array }[]; saved: { value: unknown } | null; log: string[] }
  | { ok: true; results: { name: string; ok: boolean; error?: string }[]; log: string[] }
  | { ok: false; error: string; log: string[] }

const MEMORY = 256 * 1024 * 1024
/** Safe with the stack that `client.ts` gives the process. In a test there is less. */
const STACK = 256 * 1024
const MOST_LOG = 100
const MOST_WAITING = 50

let engine: Promise<QuickJSWASMModule> | null = null

/** The formats a skill may ask for. Options come from the skill, so a wrong one is its own error. */
function format(kind: unknown, value: unknown, locales: unknown, options: unknown): string {
  const place = typeof locales === 'string' || Array.isArray(locales) ? (locales as string) : undefined
  const how = isRecord(options) ? options : undefined
  switch (kind) {
    case 'number':
      return new Intl.NumberFormat(place, how).format(String(value) as Intl.StringNumericLiteral)
    case 'date':
      if (typeof value !== 'number' || Number.isNaN(value)) return 'Invalid Date'
      return new Intl.DateTimeFormat(place, how).format(value)
    case 'list':
      return new Intl.ListFormat(place, how).format(Array.isArray(value) ? value.map(String) : [])
    case 'relative': {
      const [amount, unit] = Array.isArray(value) ? (value as unknown[]) : []
      return new Intl.RelativeTimeFormat(place, how).format(Number(amount), String(unit) as Intl.RelativeTimeFormatUnit)
    }
    default:
      return new Intl.PluralRules(place, how).select(Number(value))
  }
}

function partsOf(url: URL): Record<string, string> {
  const { href, protocol, host, hostname, port, pathname, search, hash, username, password, origin } = url
  return { href, protocol, host, hostname, port, pathname, search, hash, username, password, origin }
}
const CHANGEABLE = ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'username', 'password'] as const

function answerNow(name: string, value: unknown): unknown {
  const list: unknown[] = Array.isArray(value) ? value : []
  switch (name) {
    case 'format':
      return format(list[0], list[1], list[2], list[3])
    case 'random':
      return randomBytes(Math.min(Math.max(Number(value) || 0, 0), 65_536)).toString('base64')
    case 'uuid':
      return randomUUID()
    case 'zone':
      return Intl.DateTimeFormat().resolvedOptions().timeZone
    case 'url':
      return partsOf(new URL(String(list[0]), list[1] === null ? undefined : String(list[1])))
    case 'url-set': {
      const url = new URL(String(list[0]))
      const part = CHANGEABLE.find((entry) => entry === list[1])
      if (part) url[part] = String(list[2])
      return partsOf(url)
    }
    default:
      throw new Error('Unknown')
  }
}

/** The line of the code an error came from, because line numbers of a bundle mean nothing to anybody. */
function explain(message: string, stack: string, code: string): string {
  const line = /\(?skill\.js:(\d+)/.exec(stack)?.[1]
  const text = line === undefined ? '' : (code.split('\n')[Number(line) - 1] ?? '').trim()
  return text ? `${message}\n  at: ${text.slice(0, 160)}` : message
}

const TOO_LONG = 'It took too long, so JAY stopped it.'
const wordsFor = (message: string): string =>
  /interrupted/.test(message) ? TOO_LONG : /out of memory/.test(message) ? 'It used too much memory, so JAY stopped it.' : message

export async function runInSandbox(job: SandboxJob, web: (request: WebRequest) => Promise<WebAnswer>, stack = STACK): Promise<SandboxResult> {
  const quickjs = await (engine ??= newQuickJSWASMModuleFromVariant(sync))
  const runtime = quickjs.newRuntime()
  const deadline = Date.now() + job.seconds * 1000
  runtime.setMemoryLimit(MEMORY)
  runtime.setMaxStackSize(stack)
  runtime.setInterruptHandler(() => Date.now() > deadline)
  const context = runtime.newContext()
  const log: string[] = []
  const files: { name: string; bytes: Uint8Array }[] = []
  const waits = new Set<NodeJS.Timeout>()
  let bytesOut = 0
  let waiting = 0
  let isOver = false

  const textOf = (handle: QuickJSHandle | undefined): string => (handle ? context.getString(handle) : '')
  const failure = (handle: QuickJSHandle): string => {
    const error: unknown = context.dump(handle)
    handle.dispose()
    const { name, message, stack: trace } = isRecord(error) ? error : { name: '', message: String(error), stack: '' }
    const words = wordsFor(String(message))
    return words === message ? explain(`${typeof name === 'string' && name !== 'Error' ? `${name}: ` : ''}${words}`, String(trace), job.code) : words
  }

  return new Promise<SandboxResult>((resolve) => {
    const end = (result: SandboxResult): void => {
      if (isOver) return
      isOver = true
      clearTimeout(timer)
      for (const wait of waits) clearTimeout(wait)
      // Not from inside a call of the engine, which still needs its memory.
      setImmediate(() => {
        try {
          context.dispose()
          runtime.dispose()
        } catch {
          // A skill that was stopped halfway leaves things behind. Whoever runs another one gets a new engine.
          engine = null
        }
      })
      resolve(result)
    }
    const fail = (error: string): void => end({ ok: false, error, log })
    const timer = setTimeout(() => fail(TOO_LONG), job.seconds * 1000)

    /** Lets promises inside go on, and notices when nothing can ever finish them. */
    const goOn = (): void => {
      if (isOver) return
      const ran = runtime.executePendingJobs()
      if (ran.error) return fail(failure(ran.error))
      ran.dispose()
      if (Date.now() > deadline) fail(TOO_LONG)
      if (!isOver && waiting === 0) fail('It never finished. A promise inside it is never settled.')
    }

    const later = async (name: string, value: unknown): Promise<unknown> => {
      if (name === 'wait') {
        return new Promise((done) => {
          const wait = setTimeout(() => {
            waits.delete(wait)
            done(null)
          }, Number(value) || 0)
          waits.add(wait)
        })
      }
      if (name !== 'web' || !isRecord(value) || job.mode === 'tests') throw new Error('This isn’t possible here.')
      const { status, type, body } = await web({
        url: String(value['url']),
        method: String(value['method']),
        headers: isRecord(value['headers']) ? Object.fromEntries(Object.entries(value['headers']).map(([key, entry]) => [key, String(entry)])) : {},
        body: typeof value['body'] === 'string' ? Buffer.from(value['body'], 'base64') : null
      })
      return { status, type, body: Buffer.from(body).toString('base64') }
    }

    const host = context.newFunction('host', (nameHandle, valueHandle) => {
      const name = textOf(nameHandle)
      const value: unknown = JSON.parse(textOf(valueHandle))
      if (name === 'done') {
        finish(value)
        return context.newString('{}')
      }
      if (name === 'log') {
        if (log.length < MOST_LOG) log.push(String(value))
        return context.newString('{}')
      }
      let answer: object
      try {
        answer = { value: answerNow(name, value) }
      } catch (error) {
        answer = { error: error instanceof Error ? error.message : 'Failed' }
      }
      return context.newString(JSON.stringify(answer))
    })
    const ask = context.newFunction('ask', (nameHandle, valueHandle) => {
      const promise = context.newPromise()
      const settle = (answer: object): void => {
        waiting--
        if (isOver) return
        const text = context.newString(JSON.stringify(answer))
        promise.resolve(text)
        text.dispose()
        goOn()
      }
      waiting++
      const work = waiting > MOST_WAITING ? Promise.reject(new Error('Too much at the same time.')) : later(textOf(nameHandle), JSON.parse(textOf(valueHandle)))
      work.then((value) => settle({ value }), (error: unknown) => settle({ error: error instanceof Error ? error.message : 'Failed' }))
      return promise.handle
    })
    const file = context.newFunction('file', (nameHandle, dataHandle) => {
      const data = context.getArrayBuffer(dataHandle)
      const bytes = Uint8Array.from(data.value)
      data.dispose()
      bytesOut += bytes.length
      if (files.length < SKILL_LIMITS.resultFiles && bytesOut <= SKILL_LIMITS.fileBytes * 2) files.push({ name: textOf(nameHandle).slice(0, 200), bytes })
    })

    const finish = (value: unknown): void => {
      if (!isRecord(value)) return fail('It ended without a result.')
      if (value['ok'] !== true) return fail(explain(wordsFor(String(value['message'])), String(value['stack']), job.code))
      const result = isRecord(value['value']) ? value['value'] : {}
      if (job.mode === 'tests') {
        const results = Array.isArray(result['results']) ? result['results'].filter(isRecord) : []
        return end({ ok: true, log, results: results.map((entry) => ({ name: String(entry['name']), ok: entry['ok'] === true, ...(entry['ok'] === true ? {} : { error: explain(wordsFor(String(entry['message'])), String(entry['stack']), job.code) }) })) })
      }
      if (bytesOut > SKILL_LIMITS.fileBytes * 2) return fail('The files it made are too large.')
      const saved = isRecord(result['saved']) ? { value: result['saved']['value'] } : null
      end({ ok: true, text: String(result['text']).slice(0, SKILL_LIMITS.resultText), files, saved, log })
    }

    const evaluate = (code: string, name: string): QuickJSHandle | null => {
      const done = context.evalCode(code, name)
      if (!done.error) return done.value
      fail(failure(done.error))
      return null
    }
    const call = (owner: QuickJSHandle, name: string, ...args: QuickJSHandle[]): boolean => {
      const done = context.getProp(owner, name).consume((run) => context.callFunction(run, context.undefined, ...args))
      if (done.error) {
        fail(failure(done.error))
        return false
      }
      done.value.dispose()
      return true
    }

    const prelude = evaluate(PRELUDE, 'prelude.js')
    if (!prelude) return
    const made = context.callFunction(prelude, context.undefined, host, ask, file)
    for (const handle of [prelude, host, ask, file]) handle.dispose()
    if (made.error) return fail(failure(made.error))
    const inside = made.value
    if (job.mode === 'tests' && !call(inside, 'openTests')) return inside.dispose()
    const loaded = evaluate(job.code, 'skill.js')
    if (!loaded) return inside.dispose()
    loaded.dispose()

    const given = Object.entries(job.files)
    const buffers = context.newArray()
    given.forEach(([, { bytes }], index) => context.newArrayBuffer(Uint8Array.from(bytes).buffer).consume((buffer) => context.setProp(buffers, index, buffer)))
    const start = [
      context.newString(job.mode),
      context.newString(JSON.stringify({
        input: job.input, saved: job.saved ?? null,
        files: Object.fromEntries(given.map(([name], index) => [name, index])),
        names: Object.fromEntries(given.map(([name, { name: title }]) => [name, title]))
      })),
      buffers
    ]
    const isStarted = call(inside, 'start', ...start)
    for (const handle of [...start, inside]) handle.dispose()
    if (isStarted) goOn()
  })
}

