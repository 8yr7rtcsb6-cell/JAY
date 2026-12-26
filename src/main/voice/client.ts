import type { EngineCall, EngineCalls, EngineRequest, EngineResponse } from './protocol'

const IDLE_MS = 5 * 60_000

/** The part of Electron's `UtilityProcess` that is needed here. */
export interface EngineProcess {
  postMessage: (message: EngineRequest) => void
  kill: () => void
  on(event: 'message', listener: (message: EngineResponse) => void): unknown
  on(event: 'exit', listener: () => void): unknown
}

export interface SpeechEngine {
  call: <Call extends EngineCall>(
    call: Call,
    input: EngineCalls[Call]['input']
  ) => Promise<EngineCalls[Call]['output']>
  stop: () => void
}

/** Starts the speech process when it is first needed, and ends it after five quiet minutes. */
export function createSpeechEngine(start: () => EngineProcess): SpeechEngine {
  interface Waiting {
    resolve: (output: unknown) => void
    reject: (error: Error) => void
  }
  let engine: { process: EngineProcess; waiting: Map<number, Waiting> } | null = null
  let nextId = 0
  let idle: NodeJS.Timeout | undefined

  const stop = (): void => {
    clearTimeout(idle)
    engine?.process.kill()
  }

  const running = (): NonNullable<typeof engine> => {
    if (engine) return engine
    const started = { process: start(), waiting: new Map<number, Waiting>() }
    started.process.on('message', (response) => {
      const request = started.waiting.get(response.id)
      started.waiting.delete(response.id)
      if ('error' in response) request?.reject(new Error(response.error))
      else request?.resolve(response.output)
    })
    started.process.on('exit', () => {
      if (engine === started) engine = null
      for (const { reject } of started.waiting.values()) {
        reject(new Error('The speech engine stopped. Try again.'))
      }
      started.waiting.clear()
    })
    engine = started
    return started
  }

  return {
    call: (call, input) => {
      clearTimeout(idle)
      idle = setTimeout(stop, IDLE_MS)
      idle.unref()
      const { process, waiting } = running()
      const id = nextId++
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve: resolve as (output: unknown) => void, reject })
        process.postMessage({ id, call, input } as EngineRequest)
      })
    },
    stop
  }
}
