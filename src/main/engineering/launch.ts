import { spawn } from 'node:child_process'
import { delimiter, dirname, join } from 'node:path'

/** Something the user should read. `part` and `step` point at the feature that couldn't be done. */
export class WorkError extends Error {
  constructor(
    message: string,
    readonly where: { part?: string; step?: number; cancelled?: true } = {}
  ) {
    super(message)
  }
}
export const cancelled = (): WorkError => new WorkError('Stopped.', { cancelled: true })

/** Only what a program needs to start. Keys and tokens in JAY's own environment stay behind. */
function environment(folder: string, command: string): NodeJS.ProcessEnv {
  const kept = ['SystemRoot', 'SystemDrive', 'windir', 'ProgramFiles', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']
  const system = process.platform === 'win32' ? [join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin']
  const home = join(folder, 'home')
  return {
    ...Object.fromEntries(kept.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
    PATH: [dirname(command), ...system].join(delimiter),
    LANG: 'C.UTF-8',
    PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    ...Object.fromEntries(
      ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
        'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'BLENDER_USER_RESOURCES'
      ].map((name) => [name, home])
    )
  }
}

export interface Launch {
  command: string
  args: string[]
  /** An empty folder of its own, with a `home` in it. */
  folder: string
  seconds: number
  /** Added to the bare environment. */
  extra?: Record<string, string>
  /** Gets what the program prints, piece by piece. Without it nobody listens. */
  onOutput?: (text: string) => void
  /** For the user, when the program can't be started. */
  broken?: string
  signal?: AbortSignal | undefined
}

/** Starts a program that knows nothing of JAY, and makes sure that it ends. Resolves to its exit code. */
export const launch = ({ command, args, folder, seconds, extra, onOutput, broken = 'The program couldn’t be started. Check it in Settings.', signal }: Launch): Promise<number | null> =>
  new Promise((resolve, reject) => {
    const alone = process.platform !== 'win32'
    const child = spawn(command, args, {
      cwd: folder,
      env: { ...environment(folder, command), ...extra },
      shell: false,
      stdio: onOutput ? ['ignore', 'pipe', 'pipe'] : 'ignore',
      windowsHide: true,
      // Its own group, so a launcher script can't leave the real program running.
      detached: alone
    })
    for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', (text: string) => onOutput?.(text))
    const kill = (): void => {
      try {
        if (alone && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        // It ended by itself in the meantime.
      }
    }
    let failure: Error | null = null
    const stop = (error: Error): void => {
      failure ??= error
      kill()
    }
    const onAbort = (): void => stop(cancelled())
    const timer = setTimeout(
      () => stop(new WorkError(`This took longer than ${seconds} seconds, so JAY stopped it. Try something simpler.`)),
      seconds * 1000
    )
    const finish = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort)
    child.on('error', () => {
      finish()
      reject(new WorkError(broken))
    })
    child.on('close', (code) => {
      finish()
      kill()
      if (failure) reject(failure)
      else resolve(code)
    })
    if (signal?.aborted) onAbort()
  })
