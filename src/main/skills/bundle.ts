import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import type { Message, Plugin } from 'esbuild'
import { SkillError } from './error'
import type { Unpacked } from './npm'

const MOST_BYTES = 4 * 1024 * 1024
const BUILTIN = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)])
const nameOf = (path: string): string => path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/')

/**
 * Loaded when the first skill is built, so it costs nothing at the start. In an installed JAY the program
 * behind it lies beside the archive, because a system can't run a file from inside one.
 */
let loading: Promise<typeof import('esbuild')> | null = null
async function load(): Promise<typeof import('esbuild')> {
  const { resolve } = createRequire(import.meta.url)
  const program = resolve(`@esbuild/${process.platform}-${process.arch}/${process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'}`)
  const outside = program.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
  if (outside !== program) process.env['ESBUILD_BINARY_PATH'] = outside
  return import('esbuild')
}
const esbuild = (): Promise<typeof import('esbuild')> => (loading ??= load())

export interface Bundles {
  /** What gets installed. */
  skill: string
  /** The same skill with its tests. */
  tests: string
}
export interface Bundler {
  bundle: (code: { source: string; tests: string; packages: string[]; installed: Unpacked[] }) => Promise<Bundles>
  close: () => Promise<void>
}

function describe({ text, location }: Message): string {
  const line = location?.lineText.trim()
  return `${location ? `${location.file.replace(/^skill:/, '')}, line ${location.line}: ` : ''}${text}${line ? `\n  at: ${line.slice(0, 160)}` : ''}`
}

/**
 * Puts a skill and its packages into one file. esbuild reads and writes text here and runs none of it.
 * The packages lie in a folder of their own for that moment, and nothing outside of it can be read.
 */
export function createBundler(temporary: string): Bundler {
  const only = (folder: string, sources: Record<string, string>, packages: string[]): Plugin => ({
    name: 'jay',
    setup(on) {
      on.onResolve({ filter: /.*/ }, ({ path, importer, namespace, kind }) => {
        if (kind === 'entry-point') return { path, namespace: 'skill' }
        if (BUILTIN.has(path) && !packages.includes(nameOf(path))) {
          // Many packages ask for these and do without. A skill that asks can't work.
          return namespace === 'skill' ? { errors: [{ text: `"${path}" belongs to Node.js, which skills don’t have` }] } : { path, namespace: 'nothing' }
        }
        if (namespace !== 'skill') return undefined
        const own = path.replace(/^\.\//, '').replace(/^(skill|tests)$/, '$1.js')
        if (path.startsWith('./') && own in sources && importer !== own) return { path: own, namespace: 'skill' }
        if (/^[./\\]|^[a-z]+:/i.test(path)) return { errors: [{ text: `"${path}" can’t be imported. A skill is one file, skill.js` }] }
        if (!packages.includes(nameOf(path))) return { errors: [{ text: `"${nameOf(path)}" isn’t one of this skill’s packages (${packages.join(', ') || 'it has none'})` }] }
        return undefined
      })
      on.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'module.exports = {}', loader: 'js' }))
      on.onLoad({ filter: /.*/, namespace: 'skill' }, ({ path }) => ({ contents: sources[path] ?? '', loader: 'js', resolveDir: folder }))
      on.onLoad({ filter: /.*/, namespace: 'file' }, async ({ path }) => {
        const real = await realpath(path)
        if (!real.startsWith(folder + sep)) return { errors: [{ text: 'A package tried to read a file outside of its folder' }] }
        return { contents: await readFile(real), loader: /\.json$/i.test(real) ? 'json' : /\.wasm$/i.test(real) ? 'binary' : 'js' }
      })
    }
  })

  async function run(folder: string, entry: string, sources: Record<string, string>, packages: string[]): Promise<string> {
    try {
      const { build } = await esbuild()
      const { outputFiles } = await build({
        entryPoints: [entry], bundle: true, write: false, format: 'iife', globalName: '__skill', platform: 'browser', target: 'es2023', charset: 'utf8', legalComments: 'none', treeShaking: true,
        absWorkingDir: folder, tsconfigRaw: '{}', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [only(folder, sources, packages)]
      })
      const [file] = outputFiles
      if (!file) throw new SkillError('The code came out empty.')
      if (file.contents.length > MOST_BYTES) throw new SkillError('With its packages this skill is too large.')
      return file.text
    } catch (error) {
      if (error instanceof SkillError) throw error
      const errors = typeof error === 'object' && error !== null && 'errors' in error && Array.isArray(error.errors) ? (error.errors as Message[]) : []
      if (errors.length === 0) throw error
      throw new SkillError(errors.slice(0, 4).map(describe).join('\n'))
    }
  }

  return {
    async bundle({ source, tests, packages, installed }) {
      await mkdir(temporary, { recursive: true })
      const folder = await realpath(await mkdtemp(join(temporary, 'skill-')))
      try {
        for (const { place, files } of installed) {
          for (const [name, content] of files) {
            const path = join(folder, place, name)
            await mkdir(dirname(path), { recursive: true })
            await writeFile(path, content, { mode: 0o600 })
          }
        }
        const sources = {
          'skill.js': source,
          'tests.js': tests,
          'all.js': "export { default } from './skill.js'\nimport './tests.js'"
        }
        const [skill, all] = await Promise.all([run(folder, 'skill.js', sources, packages), run(folder, 'all.js', sources, packages)])
        return { skill, tests: all }
      } finally {
        await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
      }
    },
    close: async () => {
      if (loading) await (await loading).stop()
    }
  }
}
