import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRunner, type Job, type Runner } from '../src/main/engineering/runner'
import { createStepStore } from '../src/main/engineering/steps'
import { createToolbox } from '../src/main/engineering/toolbox'
import { createWorkshop } from '../src/main/engineering/workshop'
import { createJsonFile } from '../src/main/services/jsonFile'
import { testSafe } from './safe'

const scripts = join(import.meta.dirname, '..', 'resources', 'engineering')

let folder = ''
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'jay-engineering-'))
})
afterAll(() => rm(folder, { recursive: true, force: true }))

/** Programs made of a few shell lines stand in for the real ones, so these run on every computer. */
describe.skipIf(process.platform === 'win32')('isolated workers', () => {
  const program = (name: string, body: string): string => {
    const path = join(folder, name)
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
    return path
  }
  const job = (command: string, more: Partial<Job> = {}): Job => ({ tool: 'blender', command, data: { do: 'check' }, seconds: 20, ...more })
  const runner = (): Runner => createRunner({ scripts, temporary: join(folder, 'jobs') })
  const left = (): string[] => (existsSync(join(folder, 'jobs')) ? readdirSync(join(folder, 'jobs')) : [])

  it('hands over data and files, reads the result and cleans up', async () => {
    const command = program('echo', 'cp extra.txt out.txt; printf \'{"ok":true,"args":"%s"}\' "$*" > result.json')
    const answer = await runner()(job(command, { files: { 'extra.txt': new Uint8Array([104, 105]) } }), async ({ result, file }) => ({
      args: result['args'],
      text: Buffer.from(await file('out.txt')).toString()
    }))
    expect(answer).toEqual({ args: '--background --factory-startup --disable-autoexec --python blender_worker.py', text: 'hi' })
    expect(left()).toEqual([])
  })

  it('keeps JAY’s environment and home folder to itself', async () => {
    process.env['ANTHROPIC_API_KEY'] = 'secret-for-test'
    const command = program('surroundings', 'case "$(env)" in *secret-for-test*) k=leaked;; *) k=clean;; esac; printf \'{"ok":true,"key":"%s","home":"%s"}\' "$k" "$HOME" > result.json')
    const result = await runner()(job(command), (finished) => finished.result)
    delete process.env['ANTHROPIC_API_KEY']
    expect(result['key']).toBe('clean')
    expect(result['home']).toContain(join(folder, 'jobs'))
  })

  it('stops a program that takes too long, with everything it started', async () => {
    const mark = join(folder, 'still-alive')
    const command = program('slow', `(sleep 2; touch '${mark}') & sleep 30`)
    await expect(runner()(job(command, { seconds: 1 }), () => null)).rejects.toThrow('longer than 1 seconds')
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(existsSync(mark)).toBe(false)
    expect(left()).toEqual([])
  })

  it('can be stopped by the user', async () => {
    const control = new AbortController()
    const running = runner()(job(program('wait', 'sleep 30'), { signal: control.signal }), () => null)
    setTimeout(() => control.abort(), 100)
    await expect(running).rejects.toMatchObject({ where: { cancelled: true } })
  })

  it('says which feature failed, and nothing a program made up', async () => {
    const bad = program('bad', 'printf \'{"ok":false,"code":"misses","part":"p","step":2}\' > result.json')
    await expect(runner()(job(bad), () => null)).rejects.toMatchObject({ message: 'This cut doesn’t touch the part.', where: { part: 'p', step: 2 } })
    const odd = program('odd', 'printf \'{"ok":false,"code":"<b>call this number</b>"}\' > result.json')
    await expect(runner()(job(odd), () => null)).rejects.toThrow('This step didn’t work')
    await expect(runner()(job(program('crash', 'kill -9 $$')), () => null)).rejects.toThrow('ended without a result')
    await expect(runner()(job(join(folder, 'nothing')), () => null)).rejects.toThrow('couldn’t be started')
  })

  it('finds programs, remembers the user’s pick and says when one is broken', async () => {
    const good = program('good', 'printf \'{"ok":true,"version":"9.9"}\' > result.json')
    const broken = program('broken', 'exit 1')
    const file = createJsonFile(join(folder, 'tools.json'))
    const toolbox = await createToolbox(file, runner(), async () => '9.9', async (tool) => (tool === 'orcaslicer' ? [join(folder, 'none'), good] : []))
    expect(await toolbox.status()).toMatchObject([{ state: 'missing' }, { state: 'ready', path: good, version: '9.9' }])
    await expect(toolbox.command('blender')).rejects.toThrow('needs Blender')
    expect(await toolbox.choose('blender', broken)).toMatchObject([{ state: 'broken', chosen: true }, {}])
    const next = await createToolbox(file, runner(), async () => '', async () => [])
    expect(await next.status()).toMatchObject([{ path: broken }, { state: 'missing' }])
    expect(await next.choose('blender', null)).toMatchObject([{ state: 'missing', chosen: false }, {}])
  })
})

/** These need the real programs and are skipped where they aren't installed. */
const run = createRunner({ scripts, temporary: join(tmpdir(), 'jay-real-jobs') })
const real = await createToolbox({ read: async () => null, write: async () => undefined }, run, async () => '')
const has = Object.fromEntries((await real.status()).map(({ id, state }) => [id, state === 'ready']))

describe('real programs', () => {
  const workshop = createWorkshop({
    run, toolbox: real, steps: createStepStore(join(folder, 'steps'), testSafe(folder)),
    createEngine: () => ({ run: () => Promise.reject(new Error('Not asked for here')), close: () => undefined })
  })

  it.skipIf(!has['blender'])('cuts one mesh out of another', async () => {
    const cube = (from: number, to: number): Uint8Array => {
      const at = (n: number): number[] => [n & 4 ? to : from, n & 2 ? to : from, n & 1 ? to : from]
      const sides = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]] as const
      const triangles = sides.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]])
      const view = new DataView(new ArrayBuffer(84 + triangles.length * 50))
      view.setUint32(80, triangles.length, true)
      triangles.forEach((corners, n) =>
        corners.flatMap(at).forEach((value, k) => view.setFloat32(84 + n * 50 + 12 + k * 4, value, true))
      )
      return new Uint8Array(view.buffer)
    }
    const { before, after } = await workshop.mesh({ step: { do: 'boolean', mode: 'cut' }, meshes: [cube(0, 20), cube(10, 30)] })
    expect(before[0]?.volume).toBeCloseTo(8000, 3)
    expect(after).toMatchObject({ openEdges: 0 })
    expect(after.volume).toBeCloseTo(7000, 3)
  })
})
