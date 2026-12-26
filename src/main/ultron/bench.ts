import { link, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, parse, sep } from 'node:path'
import { ULTRON_LIMITS, type FailedTest } from '@shared/ultron'
import type { ChangedFile } from '../../../launcher/guard.cjs'
import { isRecord } from '../services/guards'
import { UltronError } from './error'
import type { Source } from './source'
import { bareEnvironment, runStep, type StepResult } from './steps'

export interface TestRun {
  passed: string[]
  failed: FailedTest[]
}

export interface Bench {
  /** A fresh copy of JAY's source, with nothing of an earlier repair in it. */
  prepare: (signal: AbortSignal) => Promise<void>
  /** Puts the files of a repair into the copy. */
  apply: (files: ChangedFile[]) => Promise<void>
  /** Null when the code fits together, otherwise what the compiler says. It runs none of the code. */
  types: (signal: AbortSignal) => Promise<string | null>
  tests: (signal: AbortSignal) => Promise<TestRun>
  /** Null when it was built. */
  build: (signal: AbortSignal) => Promise<string | null>
  /** Starts the built JAY once, hidden, with an empty account. Null when its window came up. */
  start: (signal: AbortSignal) => Promise<string | null>
  /** Where the finished build is. */
  out: string
  remove: () => Promise<void>
}

/** Tools that write next to what they read get these, and nothing else in `node_modules`. */
const TOOL_FOLDERS = ['.vite', '.vite-temp']
/** The end of the output says what went wrong. */
const tail = (text: string, lines = 40): string => text.trim().split('\n').filter((line) => !/PERM000|--trace-warnings/.test(line)).slice(-lines).join('\n').slice(-4000)
const under = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep)

/**
 * Every folder except the hidden ones, because Node can only be told what is allowed. System folders are
 * needed by the tools. The user's own files, JAY's data and other processes are not.
 */
export function readableFolders(hidden: readonly string[]): string[] {
  const { root } = parse(hidden[0] ?? '/')
  const walk = (folder: string): string[] => {
    let entries: string[]
    try {
      entries = readdirSync(folder)
    } catch {
      return []
    }
    return entries.flatMap((name) => {
      const path = join(folder, name)
      if (hidden.some((entry) => under(path, entry))) return []
      return hidden.some((entry) => under(entry, path)) ? walk(path) : [path]
    })
  }
  return walk(root)
}

interface Options {
  source: Source
  /** ULTRON's own folder. The copy lives in there. */
  folder: string
  /** JAY's Electron, which can also run as plain Node. */
  command: string
  /** Everything of the user's in JAY. */
  data: string
}

/** Where repairs are tried: a copy of JAY, in which tools run with few rights and for a limited time. */
export function createBench({ source, folder, command, data }: Options): Bench {
  const { root } = source
  const copy = join(folder, 'work')
  const home = join(copy, '.home')
  const out = join(copy, 'out')
  const modules = join(root, 'node_modules')
  const guard = join(root, 'launcher', 'isolate.cjs')

  const limits = (): string[] => {
    const own = homedir()
    const packages = realpathSync(modules)
    const family = dirname(own)
    const hidden = [own, ...(family === parse(own).root ? [] : [family]), data, root, copy, '/proc', '/root']
    const read = [...readableFolders(hidden), ...['sys', 'version', 'cpuinfo', 'meminfo', 'mounts'].map((name) => join('/proc', name)), packages, guard, copy]
    const write = [out, home, ...TOOL_FOLDERS.map((name) => join(copy, 'node_modules', name)), join(copy, 'electron.vite.config.ts.*'), '/dev/null']
    return ['--permission', '--allow-worker', '--allow-child-process', '--allow-addons', '--allow-wasi', ...read.map((path) => `--allow-fs-read=${path}`), ...write.map((path) => `--allow-fs-write=${path}`)]
  }
  const tool = (name: string): string => join(copy, 'node_modules', ...name.split('/'))
  /** Runs one of JAY's development tools as plain Node. `limited` is for whatever runs code of the copy. */
  const node = async (args: string[], seconds: number, signal: AbortSignal, limited: boolean): Promise<StepResult> => {
    const flags = limited ? limits() : []
    const env = { ...bareEnvironment(home), ELECTRON_RUN_AS_NODE: '1', CI: '1', NO_COLOR: '1' }
    const quoted = [...flags, `--require=${guard}`].map((flag) => (/\s|"/.test(flag) ? `"${flag.replaceAll('\\', '\\\\')}"` : flag)).join(' ')
    const result = await runStep({ command, args: [...flags, ...args], folder: copy, env: limited ? { ...env, NODE_OPTIONS: quoted } : env, seconds, signal })
    if (result.tookTooLong) throw new UltronError(`This took longer than ${Math.round(seconds / 60)} minutes, so JAY stopped it.`)
    return result
  }

  return {
    out,
    async prepare(signal) {
      await rm(copy, { recursive: true, force: true, maxRetries: 3 })
      await mkdir(home, { recursive: true, mode: 0o700 })
      await source.copyTo(copy)
      signal.throwIfAborted()
      // Each package is linked by itself. One link for them all would let the copy write into the real ones.
      await mkdir(join(copy, 'node_modules'))
      for (const name of TOOL_FOLDERS) await mkdir(join(copy, 'node_modules', name))
      for (const name of await readdir(modules)) {
        if (name.startsWith('.')) continue
        await symlink(realpathSync(join(modules, name)), join(copy, 'node_modules', name), 'junction').catch(() => link(join(modules, name), join(copy, 'node_modules', name)))
      }
      // Ends Vite's search for a larger project, which would go up into folders it may not read.
      await writeFile(join(copy, 'pnpm-workspace.yaml'), 'packages: []\n')
      await mkdir(out)
    },
    async apply(files) {
      for (const { path, text } of files) {
        await mkdir(dirname(join(copy, path)), { recursive: true })
        await writeFile(join(copy, path), text)
      }
    },
    async types(signal) {
      for (const project of ['tsconfig.node.json', 'tsconfig.web.json']) {
        const { code, output } = await node([tool('typescript/bin/tsc'), '--noEmit', '--pretty', 'false', '-p', project], ULTRON_LIMITS.typesSeconds, signal, false)
        if (code !== 0) return tail(output, 20) || 'The compiler stopped without saying why.'
      }
      return null
    },
    async tests(signal) {
      const report = join(home, 'tests.json')
      await rm(report, { force: true })
      const { output } = await node([tool('vitest/vitest.mjs'), 'run', '--pool=forks', '--reporter=json', `--outputFile=${report}`], ULTRON_LIMITS.testSeconds, signal, true)
      const result: unknown = await readFile(report, 'utf8').then((text) => JSON.parse(text) as unknown, () => null)
      if (!isRecord(result) || !Array.isArray(result['testResults'])) throw new UltronError(`The tests couldn’t run. ${tail(output, 6)}`)
      const run: TestRun = { passed: [], failed: [] }
      for (const file of result['testResults'] as unknown[]) {
        if (!isRecord(file)) continue
        const name = String(file['name']).split(/[\\/]/).at(-1) ?? ''
        const tests = Array.isArray(file['assertionResults']) ? file['assertionResults'].filter(isRecord) : []
        // A file that can't even be loaded has no tests to report.
        if (tests.length === 0 && file['status'] === 'failed') run.failed.push({ name, error: String(file['message']).slice(0, 1500) })
        for (const test of tests) {
          const full = `${name} > ${String(test['fullName'])}`
          if (test['status'] === 'passed') run.passed.push(full)
          else if (test['status'] === 'failed') run.failed.push({ name: full, error: (Array.isArray(test['failureMessages']) ? test['failureMessages'].join('\n') : '').slice(0, 1500) })
        }
      }
      return run
    },
    async build(signal) {
      const { code, output } = await node([tool('electron-vite/bin/electron-vite.js'), 'build'], ULTRON_LIMITS.buildSeconds, signal, true)
      return code === 0 ? null : tail(output)
    },
    async start(signal) {
      const answer = join(home, 'started.json')
      await rm(answer, { force: true })
      const screen = Object.fromEntries(['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR'].flatMap((name) => { const value = process.env[name]; return value ? [[name, value]] : [] }))
      // Its own data folder and no credential store, so it can't meet the real JAY or its keys.
      const args = [copy, `--ultron-check=${answer}`, `--user-data-dir=${join(home, 'data')}`, '--password-store=basic', '--use-mock-keychain']
      const { output, tookTooLong } = await runStep({ command, args, folder: copy, env: { ...bareEnvironment(home), ...screen }, seconds: ULTRON_LIMITS.startSeconds, signal })
      const said: unknown = await readFile(answer, 'utf8').then((text) => JSON.parse(text) as unknown, () => null)
      if (isRecord(said) && said['ok'] === true) return null
      if (isRecord(said) && typeof said['message'] === 'string') return said['message']
      return tookTooLong ? 'Its window never came up.' : tail(output, 8) || 'It ended before its window came up.'
    },
    remove: () => rm(copy, { recursive: true, force: true, maxRetries: 3 })
  }
}
