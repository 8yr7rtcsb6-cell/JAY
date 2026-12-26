import type { SandboxJob, SandboxResult, WebAnswer, WebRequest } from './engine'

export type ToSandbox = { type: 'job'; job: SandboxJob } | { type: 'answer'; id: number; answer: WebAnswer | null; error: string }
export type FromSandbox = { type: 'result'; result: SandboxResult } | { type: 'web'; id: number; request: WebRequest }

export interface SandboxProcess {
  postMessage: (message: ToSandbox) => void
  kill: () => void
  on(event: 'message', listener: (message: FromSandbox) => void): unknown
  once(event: 'exit', listener: () => void): unknown
}
export type Sandbox = (job: SandboxJob, web: (request: WebRequest) => Promise<WebAnswer>, signal?: AbortSignal) => Promise<SandboxResult>

/** What the process needs: room for deep recursion inside the engine, and no more memory than a skill may have. */
export const SANDBOX_ARGS = ['--stack-size=3900', '--max-old-space-size=512']
const GRACE_MS = 5000
const NO_WEB = async (): Promise<WebAnswer> => {
  throw new Error('This skill has no permission to use the internet.')
}
export const noWeb = NO_WEB

/** A new process for every run, which ends with it. If a skill finds a hole in the engine, it is alone in there, without JAY's keys. */
export const createSandbox = (start: () => SandboxProcess): Sandbox => (job, web, signal) =>
  new Promise((resolve) => {
    const process = start()
    let isOver = false
    const end = (result: SandboxResult): void => {
      if (isOver) return
      isOver = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      process.kill()
      resolve(result)
    }
    const fail = (error: string): void => end({ ok: false, error, log: [] })
    const stop = (): void => fail('Stopped.')
    // The engine stops itself. This is for when it can't any more.
    const timer = setTimeout(() => fail('It took too long, so JAY stopped it.'), job.seconds * 1000 + GRACE_MS)
    process.on('message', (message) => {
      if (message.type === 'result') return end(message.result)
      const { id } = message
      const answer = (value: WebAnswer | null, error = ''): void => {
        if (!isOver) process.postMessage({ type: 'answer', id, answer: value, error })
      }
      web(message.request).then(answer, (error: unknown) => answer(null, error instanceof Error ? error.message : 'The website didn’t answer.'))
    })
    process.once('exit', () => fail('It broke the sandbox’s engine, so JAY stopped it.'))
    if (signal?.aborted) return stop()
    signal?.addEventListener('abort', stop)
    process.postMessage({ type: 'job', job })
  })
