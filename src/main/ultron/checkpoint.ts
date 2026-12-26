import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { bareEnvironment, runStep } from './steps'

const PLACES = process.platform === 'win32'
  ? ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files (x86)\\Git\\cmd\\git.exe']
  : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git']
const SECONDS = 60
/** Hooks and helpers from the repository's settings would run whatever is in them. */
const PLAIN = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false', '-c', 'user.name=ULTRON', '-c', 'user.email=ultron@localhost']

export interface Checkpoints {
  /**
   * Commits everything as it is now, also what isn't committed yet. The commit hangs under `refs/ultron`,
   * so the user's branch, their index and their files stay exactly as they were. Null without Git.
   */
  make: (id: string, when: 'before' | 'after', message: string, signal: AbortSignal) => Promise<string | null>
}

/** The few fixed Git commands that a checkpoint takes. */
export function createCheckpoints({ root, folder, git = PLACES.find((path) => existsSync(path)) }: { root: string; folder: string; git?: string | undefined }): Checkpoints {
  return {
    async make(id, when, message, signal) {
      if (!git || !/^[0-9a-f-]{36}$/.test(id)) return null
      const temporary = await mkdtemp(join(folder, 'index-'))
      const run = async (args: string[]): Promise<string | null> => {
        const env = { ...bareEnvironment(temporary), GIT_INDEX_FILE: join(temporary, 'index'), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' }
        const { code, output } = await runStep({ command: git, args: [...PLAIN, ...args], folder: root, env, seconds: SECONDS, signal, raw: true })
        return code === 0 ? output.trim() : null
      }
      const ref = `refs/ultron/${id}/${when}`
      try {
        if ((await run(['rev-parse', '--is-inside-work-tree'])) !== 'true') return null
        const hasHead = (await run(['rev-parse', '--verify', '--quiet', '--short', 'HEAD'])) !== null
        if (hasHead && (await run(['read-tree', 'HEAD'])) === null) return null
        if ((await run(['add', '--all', '--', '.'])) === null) return null
        const tree = await run(['write-tree'])
        if (!tree) return null
        const made = await run(['commit-tree', tree, ...(hasHead ? ['-p', 'HEAD'] : []), '-m', message])
        if (!made || (await run(['update-ref', ref, made])) === null) return null
        return await run(['rev-parse', '--short=12', ref])
      } finally {
        await rm(temporary, { recursive: true, force: true })
      }
    }
  }
}
