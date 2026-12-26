import { spawn } from 'node:child_process'
import { delimiter } from 'node:path'
import { clean } from './clean'

const MOST_OUTPUT = 40_000

export interface Step {
  /** Always JAY's own Electron. Which file it runs is decided in `bench.ts`, never by a model. */
  command: string
  args: string[]
  folder: string
  env: Record<string, string>
  seconds: number
  signal: AbortSignal
  /** For programs whose answer JAY reads itself. Everything that is shown gets cleaned of secrets. */
  raw?: true
}
export interface StepResult {
  code: number | null
  output: string
  tookTooLong: boolean
}

const KEPT = ['SystemRoot', 'SystemDrive', 'windir', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']
/** Only what a program needs to start. Keys and tokens in JAY's own environment stay behind. */
export const bareEnvironment = (home: string): Record<string, string> => ({
  ...Object.fromEntries(KEPT.flatMap((name) => { const value = process.env[name]; return value ? [[name, value]] : [] })),
  PATH: process.platform === 'win32' ? `${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32` : ['/usr/bin', '/bin'].join(delimiter),
  LANG: 'C.UTF-8',
  ...Object.fromEntries(['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'].map((name) => [name, home]))
})

/** Runs one fixed program without a shell, and makes sure that it ends together with everything it started. */
export const runStep = ({ command, args, folder, env, seconds, signal, raw }: Step): Promise<StepResult> =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const alone = process.platform !== 'win32'
    const child = spawn(command, args, { cwd: folder, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: alone })
    let output = ''
    let tookTooLong = false
    const kill = (): void => {
      try {
        if (alone && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        // It ended by itself in the meantime.
      }
    }
    const hear = (chunk: Buffer): void => { output = (output + chunk.toString('utf8')).slice(-MOST_OUTPUT) }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    const timer = setTimeout(() => {
      tookTooLong = true
      kill()
    }, seconds * 1000)
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
    }
    signal.addEventListener('abort', kill)
    child.on('error', (error) => {
      finish()
      reject(error)
    })
    child.on('close', (code) => {
      finish()
      kill()
      if (signal.aborted) reject(signal.reason as Error)
      else resolve({ code, output: raw ? output : clean(output.replace(/\u001b\[[0-9;]*m/g, ''), MOST_OUTPUT), tookTooLong })
    })
  })
