import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { createServer as createTcp, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { START_CHECK_IDS, type Machine, type MachineDraft, type MachineStatus } from '../src/shared/forge'
import type { Vault } from '../src/main/cloud/vault'
import { takePicture } from '../src/main/forge/camera'
import { createForge, type ApprovalQuestion, type Forge } from '../src/main/forge/forge'
import { ForgeError } from '../src/main/forge/gcode'
import { digest, http, isOwnNetwork, parseAddress } from '../src/main/forge/http'
import { createDuet } from '../src/main/forge/links/duet'
import { createMoonraker } from '../src/main/forge/links/moonraker'
import { createOctoPrint } from '../src/main/forge/links/octoprint'
import { createPrusaLink } from '../src/main/forge/links/prusalink'
import { createAsk, createRobot } from '../src/main/forge/links/robot'
import { report, type Approved, type Link } from '../src/main/forge/links/types'
import { parsePrepare, parseStart } from '../src/main/forge/parse'
import { createForgeStore } from '../src/main/forge/store'
import { runTask, type Compute } from '../src/main/forge/tasks'
import { testSafe } from './safe'

const GCODE = new Uint8Array(Buffer.from('M104 S210\nG28\nG1 X10 Y10 Z0.2 F600\nG1 X60 E2\nG1 Y60 E2\n'))
const all = [...START_CHECK_IDS]
let folder = ''
const servers: { close: () => unknown }[] = []
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), 'jay-forge-'))))
afterEach(async () => {
  for (const server of servers.splice(0)) server.close()
  await rm(folder, { recursive: true, force: true })
})

const memoryVault = (): Vault => {
  const held = new Map<string, string>()
  return {
    has: (id) => held.has(id), get: async (id) => held.get(id) ?? null,
    set: async (id, secret) => void held.set(id, secret), remove: async (id) => void held.delete(id)
  }
}
const compute = (async (task) => {
  const reply = runTask(task)
  if (!reply.ok) throw new ForgeError(reply.message)
  return reply.value
}) as Compute
const draft = (more: Partial<MachineDraft> = {}): MachineDraft => ({ name: 'Bench', kind: 'printer', link: 'octoprint', width: 200, depth: 200, height: 200, address: 'http://192.168.1.5', ...more })

interface Bench {
  forge: Forge
  link: { [K in keyof Omit<Link, 'picture'>]: ReturnType<typeof vi.fn> }
  approve: ReturnType<typeof vi.fn<(question: ApprovalQuestion) => Promise<boolean>>>
  clock: { now: number }
  id: string
  job: string
}
async function bench(more: Partial<MachineDraft> = {}, requireMachines = (): void => undefined): Promise<Bench> {
  const link = {
    status: vi.fn(async () => report('idle')), start: vi.fn(async (_: Approved) => undefined), pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined), stop: vi.fn(async () => undefined), camera: vi.fn(async () => null)
  }
  const approve = vi.fn(async (_: ApprovalQuestion) => true)
  const clock = { now: Date.parse('2026-01-01T10:00:00Z') }
  const forge = createForge({
    store: await createForgeStore(folder, testSafe(folder)), vault: memoryVault(), http, compute, approve, requireMachines,
    clipboard: { read: () => ' secret-key ', clear: async () => undefined },
    slicer: { command: async () => '', slice: async () => GCODE, presets: { printers: async () => [], choices: async () => ({ qualities: [], materials: [], quality: '', material: '' }), settings: async () => ({ machine: {}, process: {}, filament: {} }) } },
    now: () => new Date(clock.now), link: () => link
  })
  const id = (await forge.add(draft(more))).machines[0]?.id ?? ''
  const job = more.kind === 'arm' ? '' : ((await forge.open(id, 'part.gcode', GCODE)).jobs[0]?.id ?? '')
  return { forge, link, approve, clock, id, job }
}

describe('a plan without real machines', () => {
  it('can’t set one up or start it, but can always watch, pause, stop and remove it', async () => {
    let allowed = true
    const { forge, link, approve, id, job } = await bench({}, () => {
      if (!allowed) throw new Error('Not in this plan')
    })
    allowed = false
    await expect(forge.add(draft())).rejects.toThrow('Not in this plan')
    await expect(forge.connect(id)).rejects.toThrow('Not in this plan')
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('Not in this plan')
    expect(approve).not.toHaveBeenCalled()
    expect(link.start).not.toHaveBeenCalled()

    link.status.mockResolvedValue(report('running'))
    expect((await forge.statuses())[0]?.state).toBe('running')
    await forge.act(id, 'pause')
    await forge.act(id, 'stop')
    expect(link.pause).toHaveBeenCalledTimes(1)
    expect(link.stop).toHaveBeenCalledTimes(1)
    link.status.mockResolvedValue(report('paused'))
    await forge.act(id, 'resume')
    expect(link.resume).toHaveBeenCalledTimes(1)
    link.status.mockResolvedValue(report('idle'))
    await forge.statuses()
    expect((await forge.remove(id)).machines).toHaveLength(0)
  })
})

describe('the approval gate', () => {
  it('starts exactly the approved bytes, once, after a yes', async () => {
    const { forge, link, approve, id, job } = await bench()
    await forge.start({ machine: id, job, checks: all })
    expect(approve).toHaveBeenCalledTimes(1)
    const question = approve.mock.calls[0]?.[0]
    expect(question?.title).toBe('Start Bench now?')
    expect(question?.detail).toContain('192.168.1.5')
    expect(question?.detail).toContain(createHash('sha256').update(GCODE).digest('hex').slice(0, 12))
    const [sent] = link.start.mock.calls[0] as [Approved]
    expect(Buffer.from(sent.file).equals(GCODE)).toBe(true)
    expect(sent.name).toMatch(/^jay-part-[0-9a-f]{8}\.gcode$/)
    expect(forge.data().log.map(({ event }) => event)).toEqual(['started', 'approved'])
    // The yes is used up.
    await forge.start({ machine: id, job, checks: all })
    expect(approve).toHaveBeenCalledTimes(2)
  })

  it('does nothing after a no', async () => {
    const { forge, link, approve, id, job } = await bench()
    approve.mockResolvedValue(false)
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('Nothing was started')
    expect(link.start).not.toHaveBeenCalled()
    expect(forge.data().log.map(({ event }) => event)).toEqual(['declined'])
  })

  it('wants every point confirmed before it even asks', async () => {
    const { forge, approve, id, job } = await bench()
    await expect(forge.start({ machine: id, job, checks: all.slice(1) })).rejects.toThrow('Confirm every point')
    await expect(forge.start({ machine: id, job, checks: [] })).rejects.toThrow('Confirm every point')
    expect(approve).not.toHaveBeenCalled()
  })

  it.each(['offline', 'busy', 'running', 'paused', 'attention', 'fault'] as const)('refuses a machine that is %s', async (state) => {
    const { forge, link, approve, id, job } = await bench()
    link.status.mockResolvedValue(report(state))
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow(ForgeError)
    expect(approve).not.toHaveBeenCalled()
    expect(link.start).not.toHaveBeenCalled()
  })

  it('looks again after the yes, because time has passed', async () => {
    const { forge, link, approve, id, job } = await bench()
    approve.mockImplementation(async () => {
      link.status.mockResolvedValue(report('fault', 'Door open'))
      return true
    })
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('stopped for safety')
    expect(link.start).not.toHaveBeenCalled()
  })

  it('doesn’t take an old answer', async () => {
    const { forge, link, approve, clock, id, job } = await bench()
    approve.mockImplementation(async () => {
      clock.now += 121_000
      return true
    })
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('two minutes')
    expect(link.start).not.toHaveBeenCalled()
  })

  it('notices a file that was changed on the disk, also while the question is open', async () => {
    const { forge, link, approve, id, job } = await bench()
    const [name = ''] = await readdir(join(folder, 'files'))
    approve.mockImplementation(async () => {
      await writeFile(join(folder, 'files', name), 'G1 X999 E1')
      return true
    })
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('has changed')
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('has changed')
    expect(approve).toHaveBeenCalledTimes(1)
    expect(link.start).not.toHaveBeenCalled()
  })

  it('asks one question at a time, and lets nothing about the machine change meanwhile', async () => {
    const { forge, link, approve, id, job } = await bench()
    let answer: (yes: boolean) => void = () => undefined
    approve.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const first = forge.start({ machine: id, job, checks: all })
    await vi.waitFor(() => expect(approve).toHaveBeenCalled())
    await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow('about to start')
    await expect(forge.change(id, draft({ address: 'http://192.168.1.6' }))).rejects.toThrow('about to start')
    await expect(forge.removeJob(job)).rejects.toThrow('about to start')
    answer(true)
    await first
    expect(link.start).toHaveBeenCalledTimes(1)
  })

  it('never sends a file with a forbidden command, one that is too large, or one for the simulator', async () => {
    const { forge, approve, id } = await bench()
    const open = async (text: string): Promise<string> => (await forge.open(id, 'x', new Uint8Array(Buffer.from(text)))).jobs[0]?.id ?? ''
    for (const text of ['M999\nG1 X1 E1 F9\nG1 X2 E1', 'G28\nG1 X1 Y1 Z1 F9\nG1 X900 E1']) {
      const job = await open(text)
      await expect(forge.start({ machine: id, job, checks: all })).rejects.toThrow(ForgeError)
    }
    expect(approve).not.toHaveBeenCalled()
  })

  it('never sends a file to another machine', async () => {
    const { forge, approve, job } = await bench()
    const other = (await forge.add(draft({ name: 'Other' }))).machines[1]?.id ?? ''
    await expect(forge.start({ machine: other, job, checks: all })).rejects.toThrow('another machine')
    expect(approve).not.toHaveBeenCalled()
  })

  it('asks before going on, but never before pausing or stopping', async () => {
    const { forge, link, approve, id } = await bench()
    await forge.act(id, 'pause')
    await forge.act(id, 'stop')
    expect(approve).not.toHaveBeenCalled()
    link.status.mockResolvedValue(report('paused'))
    approve.mockResolvedValue(false)
    await expect(forge.act(id, 'resume')).rejects.toThrow('Nothing was started')
    expect(link.resume).not.toHaveBeenCalled()
    approve.mockResolvedValue(true)
    await forge.act(id, 'resume')
    expect(link.resume).toHaveBeenCalledTimes(1)
  })

  it('sends a stop at once, however slowly the machine answers, and says what to do when it fails', async () => {
    const { forge, link, id } = await bench()
    link.status.mockReturnValue(new Promise(() => undefined))
    await forge.act(id, 'stop')
    expect(link.stop).toHaveBeenCalledTimes(1)
    await forge.act(id, 'pause')
    expect(link.pause).toHaveBeenCalledTimes(1)

    link.stop.mockRejectedValue(new ForgeError('It doesn’t answer.'))
    await expect(forge.act(id, 'stop')).rejects.toThrow('didn’t confirm that it stopped. Use the stop on the machine itself.')
    expect(forge.data().log[0]).toMatchObject({ event: 'failed' })
  })

  it('has no emergency stop for a real machine, neither to press nor to release', async () => {
    const { forge, id } = await bench()
    await expect(forge.act(id, 'release')).rejects.toThrow('Use the one on the machine')
    await expect(forge.act(id, 'press')).rejects.toThrow('Use the one on the machine')
  })

  it('starts only programs that are on the robot', async () => {
    const { forge, link, approve, id } = await bench({ kind: 'arm', link: 'robot', address: '192.168.1.9' })
    await expect(forge.start({ machine: id, program: 'a.urp\nunlock protective stop', checks: all })).rejects.toThrow('name of a program')
    expect(approve).not.toHaveBeenCalled()
    await forge.start({ machine: id, program: 'sorting.urp', checks: all })
    expect(approve.mock.calls[0]?.[0].detail).toContain('JAY can’t see what it does')
    expect(link.start).toHaveBeenCalledWith({ name: 'sorting.urp', file: new Uint8Array() })
  })

  it('is out of reach for everything that an AI model writes', async () => {
    const read = async (path: string): Promise<string[]> => {
      const entries = await readdir(path, { recursive: true, withFileTypes: true })
      return Promise.all(entries.filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name)).map(async (entry) => `${entry.name}\n${await readFile(join(entry.parentPath, entry.name), 'utf8')}`))
    }
    const src = join(import.meta.dirname, '../src')
    const thinking = [...(await read(join(src, 'main/assistant'))), ...(await read(join(src, 'main/council'))), ...(await read(join(src, 'main/voice'))), await readFile(join(src, 'shared/workspace.ts'), 'utf8')]
    for (const file of thinking) expect(file).not.toMatch(/forge\//i)
    // Only Forge’s own page can ask. The chat, the voice and the hands have no way to it.
    for (const part of ['features/chat', 'features/voice', 'features/hands', 'features/jay', 'features/council', 'features/stage', 'lib', 'stores']) {
      for (const file of await read(join(src, 'renderer/src', part))) if (!file.startsWith('forge.ts\n')) expect(file).not.toMatch(/jay\.forge|stores\/forge/)
    }
    // Nothing here knows how to clear a safety stop, release brakes or switch a machine on.
    for (const file of await read(join(src, 'main/forge'))) {
      expect(file).not.toMatch(/unlock protective stop|restart safety|brake release|power on'|firmware_restart['`]|printer\/restart|emergency_stop['`]|connection['`], \{/)
    }
  })
})

describe('machines', () => {
  it('forgets the key and the camera when the address changes', async () => {
    const { forge, id } = await bench()
    await forge.connect(id)
    await forge.allowCamera(id, 'http://192.168.1.5/snap')
    expect(forge.data().machines[0]).toMatchObject({ secret: true, camera: { allowed: true } })
    await forge.change(id, draft({ name: 'New name' }))
    expect(forge.data().machines[0]).toMatchObject({ name: 'New name', secret: true, camera: { allowed: true } })
    await forge.change(id, draft({ address: 'http://192.168.1.77' }))
    expect(forge.data().machines[0]).toMatchObject({ secret: false, camera: { address: '', allowed: false } })
    expect(await readFile(join(folder, 'machines.json'), 'utf8')).not.toContain('secret-key')
  })
  it('comes back with its machines and files', async () => {
    const { id, job } = await bench()
    const { data } = await createForgeStore(folder, testSafe(folder))
    expect([data.machines[0]?.id, data.jobs[0]?.id]).toEqual([id, job])
  })
  it('shows a camera only after the user allowed it', async () => {
    const { forge, id } = await bench()
    await expect(forge.picture(id)).rejects.toThrow('haven’t allowed')
    await expect(forge.allowCamera(id, 'http://8.8.8.8/cam.jpg')).rejects.toThrow(ForgeError)
    await expect(forge.allowCamera(id, 'file:///etc/passwd')).rejects.toThrow('http://')
  })
})

describe('simulated machines', () => {
  it('run, pause, go on and finish without asking', async () => {
    const { forge, approve, clock, id, job } = await bench({ link: 'simulated' })
    const status = async (): Promise<MachineStatus | undefined> => (await forge.statuses())[0]
    const seconds = forge.data().jobs[0]?.facts.seconds ?? 0
    await forge.start({ machine: id, job, checks: [] })
    clock.now += (seconds / 2) * 1000
    expect((await status())?.work?.progress).toBeCloseTo(0.5, 1)
    await forge.act(id, 'pause')
    clock.now += 60_000
    expect(await status()).toMatchObject({ state: 'paused', work: { progress: expect.closeTo(0.5, 1) as number } })
    await forge.act(id, 'resume')
    clock.now += seconds * 1000
    expect(await status()).toMatchObject({ state: 'idle', message: 'Finished part', work: null })
    expect(approve).not.toHaveBeenCalled()
  })
  it('stay stopped until somebody releases the emergency stop, and the job is gone', async () => {
    const { forge, id, job } = await bench({ link: 'simulated' })
    await forge.start({ machine: id, job, checks: [] })
    await forge.act(id, 'press')
    expect((await forge.statuses())[0]).toMatchObject({ state: 'fault', work: null })
    await expect(forge.start({ machine: id, job, checks: [] })).rejects.toThrow('stopped for safety')
    await forge.act(id, 'release')
    expect((await forge.statuses())[0]).toMatchObject({ state: 'idle', work: null })
    await forge.start({ machine: id, job, checks: [] })
  })
})

describe('the user’s own network', () => {
  it.each([['127.0.0.1', true], ['192.168.1.4', true], ['10.1.2.3', true], ['172.20.0.1', true], ['100.100.1.1', true], ['fd00::1', true], ['8.8.8.8', false], ['172.32.0.1', false], ['2001:4860::1', false], ['::ffff:8.8.8.8', false], ['0.0.0.0', false]])('%s: %s', (address, own) =>
    expect(isOwnNetwork(address)).toBe(own)
  )
  it.each(['http://8.8.8.8', 'ftp://192.168.1.1', 'http://user:pass@192.168.1.1', '', 'http://2130706433.0/', 'http://134744072/'])('refuses %s', (address) => expect(() => parseAddress(address)).toThrow(ForgeError))
  it('answers a digest challenge as in RFC 2617', () => {
    const answer = digest('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"', {
      method: 'GET', path: '/dir/index.html', user: 'Mufasa', password: 'Circle Of Life', nonce: '0a4f113b'
    })
    expect(answer).toContain('response="6629fae49393a05397450978507c4ef1"')
  })
})

/* Machines as their makers describe them, so every step of a conversation can be checked. */

interface Seen {
  method: string
  path: string
  headers: IncomingMessage['headers']
  body: Buffer
}
type Answer = { status?: number; json?: unknown; body?: Buffer; headers?: Record<string, string> } | undefined
async function serve(answer: (seen: Seen) => Answer): Promise<{ address: string; seen: Seen[] }> {
  const seen: Seen[] = []
  const server: Server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      const entry = { method: request.method ?? '', path: request.url ?? '', headers: request.headers, body: Buffer.concat(parts) }
      seen.push(entry)
      const { status = 200, json, body, headers = {} } = answer(entry) ?? { status: 404 }
      response.writeHead(status, headers)
      response.end(body ?? (json === undefined ? '' : JSON.stringify(json)))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen }
}
const at = (address: string, more: Partial<Machine> = {}): Machine => ({
  id: 'x', name: 'x', kind: 'printer', link: 'octoprint', address, user: '', size: [200, 200, 200], fullPower: 255, preset: '', camera: { address: '', allowed: false }, secret: true, ...more
})
const approved: Approved = { name: 'jay-part-12345678.gcode', file: GCODE }
const secret = async (): Promise<string> => 'KEY'
const steps = (seen: Seen[]): string[] => seen.map(({ method, path }) => `${method} ${path}`)

describe('OctoPrint', () => {
  const server = (chosen: object = { name: approved.name, size: GCODE.length }, flags: object = { printing: true }) =>
    serve(({ method, path }) => {
      if (path === '/api/job' && method === 'GET') return { json: { job: { file: chosen }, progress: { completion: 40, printTime: 60, printTimeLeft: 90 } } }
      if (path === '/api/files/local') return { status: 201, json: {} }
      if (path.startsWith('/api/printer')) return { json: { state: { text: 'Printing', flags: { operational: true, ...flags } }, temperature: { tool0: { actual: 209.8, target: 210 }, bed: { actual: 60, target: 60 } } } }
      return { status: 204 }
    })
  it('uploads, chooses, looks at the choice, and only then starts', async () => {
    const { address, seen } = await server()
    await createOctoPrint({ machine: at(address), http, secret }).start(approved)
    expect(steps(seen)).toEqual(['POST /api/files/local', `POST /api/files/local/${approved.name}`, 'GET /api/job', 'POST /api/job'])
    expect(seen.every(({ headers }) => headers['x-api-key'] === 'KEY')).toBe(true)
    expect(seen[0]?.body.includes(Buffer.from(GCODE))).toBe(true)
    expect(seen[0]?.body.toString()).toMatch(/name="print"\r\n\r\nfalse/)
    expect(JSON.parse(seen[3]?.body.toString() ?? '')).toEqual({ command: 'start' })
  })
  it('doesn’t start a different file', async () => {
    const { address, seen } = await server({ name: 'other.gcode', size: 5 })
    await expect(createOctoPrint({ machine: at(address), http, secret }).start(approved)).rejects.toThrow('different file')
    expect(steps(seen)).not.toContain('POST /api/job')
  })
  it('isn’t paused before it has stopped, because it would ignore going on', async () => {
    const state = async (flags: object): Promise<string> => (await createOctoPrint({ machine: at((await server(undefined, flags)).address), http, secret }).status()).state
    expect([await state({ pausing: true, paused: false }), await state({ paused: true }), await state({ resuming: true })]).toEqual(['busy', 'paused', 'busy'])
  })
  it('reports what it is doing', async () => {
    const { address } = await server()
    expect(await createOctoPrint({ machine: at(address), http, secret }).status()).toMatchObject({
      state: 'running', work: { name: approved.name, progress: 0.4, left: 90 }, temperatures: [{ name: 'Nozzle', now: 209.8 }, { name: 'Bed' }]
    })
  })
})

describe('PrusaLink', () => {
  it('signs in with digest, stores the file without printing, then starts it', async () => {
    const { address, seen } = await serve(({ method, path, headers }) => {
      if (!headers.authorization) return { status: 401, headers: { 'WWW-Authenticate': 'Digest realm="Printer API", nonce="abc", stale="false"' } }
      if (path === '/api/v1/storage') return { json: { storage_list: [{ path: '/local', read_only: true, available: true }, { path: '/usb', read_only: false, available: true }] } }
      if (path === '/api/v1/status') return { json: { printer: { state: 'ATTENTION', temp_nozzle: 30, target_nozzle: 0 }, job: { id: 7, progress: 12, time_remaining: 100, time_printing: 5 } } }
      if (method === 'GET' && path.startsWith('/api/v1/files')) return { json: { size: GCODE.length } }
      if (path === '/api/v1/job') return { json: { file: { display_name: 'part.gcode' } } }
      return { status: method === 'PUT' && path.startsWith('/api/v1/files') ? 201 : 204 }
    })
    const link = createPrusaLink({ machine: at(address, { link: 'prusalink' }), http, secret })
    await link.start(approved)
    const sent = seen.filter(({ headers }) => headers.authorization)
    expect(steps(sent)).toEqual(['GET /api/v1/storage', `PUT /api/v1/files/usb/${approved.name}`, `GET /api/v1/files/usb/${approved.name}`, `POST /api/v1/files/usb/${approved.name}`])
    expect(sent[1]?.headers).toMatchObject({ 'print-after-upload': '?0', authorization: expect.stringContaining('username="maker"') as string })
    expect(sent[1]?.body.equals(GCODE)).toBe(true)
    expect(seen.some(({ headers }) => JSON.stringify(headers).includes('KEY'))).toBe(false)
    expect(await link.status()).toMatchObject({ state: 'attention', work: { name: 'part.gcode', progress: 0.12 } })
    await link.pause()
    expect(steps(seen).at(-1)).toBe('PUT /api/v1/job/7/pause')
  })
})

describe('Moonraker', () => {
  const server = (hooks: object, stats: object) =>
    serve(({ path }) => {
      if (path === '/server/info') return { json: { result: { klippy_connected: true } } }
      if (path.startsWith('/printer/objects/query')) return { json: { result: { status: { webhooks: hooks, print_stats: stats, virtual_sdcard: { progress: 0.5 }, extruder: { temperature: 200, target: 210 } } } } }
      if (path === '/server/webcams/list') return { json: { result: { webcams: [{ enabled: true, snapshot_url: '/webcam/?action=snapshot' }] } } }
      return { status: path === '/server/files/upload' ? 201 : 200, json: { result: 'ok' } }
    })
  it('sends a checksum along and starts the file by name', async () => {
    const { address, seen } = await server({ state: 'ready' }, { state: 'printing', print_duration: 100, filename: 'a.gcode' })
    const link = createMoonraker({ machine: at(address, { link: 'moonraker' }), http, secret })
    await link.start(approved)
    expect(steps(seen)).toEqual(['POST /server/files/upload', `POST /printer/print/start?filename=${approved.name}`])
    expect(seen[0]?.body.toString()).toContain(createHash('sha256').update(GCODE).digest('hex'))
    expect(await link.status()).toMatchObject({ state: 'running', work: { progress: 0.5, elapsed: 100, left: 100 } })
    expect(await link.camera()).toBe('http://127.0.0.1/webcam/?action=snapshot')
  })
  it('leaves a shutdown to the person at the printer', async () => {
    const { address } = await server({ state: 'shutdown', state_message: 'MCU shutdown: stop\nOnce resolved…' }, {})
    expect(await createMoonraker({ machine: at(address), http, secret }).status()).toMatchObject({ state: 'fault', message: 'MCU shutdown: stop Once resolved…' })
  })
})

describe('Duet', () => {
  const server = (mode: string, status = 'idle') => {
    let known = false
    return serve(({ path }) => {
      if (path.startsWith('/rr_connect')) {
        known = true
        return { json: path.includes('password=KEY') ? { err: 0, sessionKey: 42 } : { err: 1 } }
      }
      if (!known) return { status: 401 }
      if (path === '/rr_model?key=state') return { json: { result: { status, machineMode: mode } } }
      if (path === '/rr_model?key=job') return { json: { result: { file: { size: 200, fileName: '0:/gcodes/a.gcode' }, filePosition: 50 } } }
      if (path === '/rr_model?key=heat') return { json: { result: { heaters: [{ current: 60, active: 60, state: 'active' }], bedHeaters: [0] } } }
      if (path.startsWith('/rr_upload')) return { json: { err: 0 } }
      return { json: { buff: 200 } }
    })
  }
  it('signs in, checks the machine’s mode and starts the file it stored', async () => {
    const { address, seen } = await server('CNC')
    await createDuet({ machine: at(address, { kind: 'cnc' }), http, secret }).start(approved)
    expect(seen[1]?.headers['x-session-key']).toBe('42')
    expect(decodeURIComponent(seen.at(-1)?.path ?? '')).toBe(`/rr_gcode?gcode=M32 "0:/gcodes/${approved.name}"`)
    expect(seen.at(-2)?.path).toMatch(/&crc32=[0-9a-f]{1,8}$/)
  })
  it('doesn’t send a milling file to a machine that is set up for printing', async () => {
    const { address, seen } = await server('FFF')
    await expect(createDuet({ machine: at(address, { kind: 'cnc' }), http, secret }).start(approved)).rejects.toThrow('set up as FFF')
    expect(steps(seen).some((step) => /upload|gcode/.test(step))).toBe(false)
  })
  it('knows an emergency stop when it sees one', async () => {
    const { address } = await server('FFF', 'halted')
    expect(await createDuet({ machine: at(address), http, secret }).status()).toMatchObject({ state: 'fault', temperatures: [{ name: 'Bed', now: 60 }] })
  })
})

describe('Universal Robots', () => {
  async function robot(answers: Record<string, string>): Promise<{ link: Link; heard: string[] }> {
    const heard: string[] = []
    const server = createTcp((socket) => {
      socket.write('Connected: Universal Robots Dashboard Server\n')
      socket.on('error', () => undefined)
      socket.on('data', (data) => {
        for (const line of data.toString().split('\n').filter(Boolean)) {
          heard.push(line)
          socket.write(`${answers[line] ?? `could not understand: '${line}'`}\n`)
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    return { heard, link: createRobot({ machine: at('http://127.0.0.1') }, createAsk('http://127.0.0.1', (server.address() as AddressInfo).port)) }
  }
  const fine = { robotmode: 'Robotmode: RUNNING', safetystatus: 'Safetystatus: NORMAL', programState: 'STOPPED sorting.urp', 'is in remote control': 'true' }

  it('loads a program, waits until it is there, then plays it', async () => {
    const { link, heard } = await robot({ ...fine, 'load sorting.urp': 'Loading program: /programs/sorting.urp', play: 'Starting program' })
    expect((await link.status()).state).toBe('idle')
    heard.length = 0
    await link.start({ name: 'sorting.urp', file: new Uint8Array() })
    expect(heard).toEqual(['load sorting.urp', 'programState', 'play'])
  })
  it.each([
    [{ safetystatus: 'Safetystatus: PROTECTIVE_STOP' }, 'fault'],
    [{ safetystatus: 'Safetystatus: ROBOT_EMERGENCY_STOP' }, 'fault'],
    [{ safetystatus: 'something new' }, 'fault'],
    [{ robotmode: 'Robotmode: POWER_OFF' }, 'attention'],
    [{ 'is in remote control': 'false' }, 'attention'],
    [{ programState: 'PLAYING sorting.urp' }, 'running']
  ])('with %j it is %s', async (more, state) => expect((await (await robot({ ...fine, ...more })).link.status()).state).toBe(state))
  it('doesn’t play when the robot refuses to load', async () => {
    const { link, heard } = await robot({ ...fine, 'load sorting.urp': 'File not found: sorting.urp' })
    await expect(link.start({ name: 'sorting.urp', file: new Uint8Array() })).rejects.toThrow('File not found')
    expect(heard).not.toContain('play')
  })
})

describe('cameras', () => {
  const picture = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7), Buffer.from([0xff, 0xd9])])
  it('takes a snapshot, or the first picture of a stream', async () => {
    const { address } = await serve(({ path }): Answer => {
      if (path === '/snap') return { body: picture, headers: { 'Content-Type': 'image/jpeg' } }
      if (path === '/page') return { body: Buffer.from('<html>'), headers: { 'Content-Type': 'text/html' } }
      if (path === '/away') return { status: 302, headers: { Location: 'http://192.168.1.1/' } }
      const part = Buffer.concat([Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${picture.length}\r\n\r\n`), picture, Buffer.from('\r\n')])
      return { body: Buffer.concat([part, part, part]), headers: { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' } }
    })
    expect(Buffer.from(await takePicture(`${address}/snap`, http)).equals(picture)).toBe(true)
    expect(Buffer.from(await takePicture(`${address}/stream`, http)).equals(picture)).toBe(true)
    await expect(takePicture(`${address}/page`, http)).rejects.toThrow('no picture at this address')
    await expect(takePicture(`${address}/away`, http)).rejects.toThrow('no picture right now')
  })
})

describe('requests from the window', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  it('takes nothing it doesn’t know', () => {
    expect(parseStart({ machine: id, job: id, checks: [] })).toEqual({ machine: id, job: id, checks: [] })
    expect(() => parseStart({ machine: id, job: id, checks: [], approved: true })).toThrow('approved')
    expect(() => parseStart({ machine: id, checks: ['sure'] })).toThrow('checks')
    expect(() => parsePrepare({ machine: id, name: 'x', recipe: { make: 'layers' }, stl: 'G1 X0' })).toThrow('missing')
    expect(() => parsePrepare({ machine: id, name: 'x', recipe: { make: 'layers', material: 'PLA', layer: 0.2, infill: 20 }, stl: 'G1 X0' })).toThrow('isn’t a file')
  })
})
