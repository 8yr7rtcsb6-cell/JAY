import { randomUUID } from 'node:crypto'
import {
  checkJob, isRobotProgram, LINK_INFO, PACES, PLATE_NAMES, RECIPES_FOR, sizeText, START_CHECK_IDS, START_CHECKS,
  type Finding, type ForgeData, type ForgeEntry, type ForgeJob, type Machine, type MachineDraft, type MachineStatus, type Recipe, type SlicerChoices, type SlicerPrinter, type StartCheck, type ToolPath
} from '@shared/forge'
import type { Vault } from '../cloud/vault'
import { takePicture } from './camera'
import { ForgeError, type Reading } from './gcode'
import { parseAddress, type Http } from './http'
import { createDuet } from './links/duet'
import { createMoonraker } from './links/moonraker'
import { askOctoPrint, createOctoPrint } from './links/octoprint'
import { createPrusaLink } from './links/prusalink'
import { createRobot } from './links/robot'
import { report, type Link, type LinkTools } from './links/types'
import type { Presets } from './presets'
import { createSimulator, type Simulator } from './simulator'
import type { Slice } from './slicer'
import { machineOf, sha256, type ForgeStore } from './store'
import type { Compute } from './tasks'

/** What a person reads before a real machine moves. */
export interface ApprovalQuestion {
  title: string
  detail: string
  yes: string
}

export interface ForgeOptions {
  store: ForgeStore
  vault: Vault
  http: Http
  clipboard: { read: () => string | Promise<string>; clear: (key: string) => Promise<void> }
  compute: Compute
  slicer: { command: () => Promise<string>; slice: Slice; presets: Presets }
  /**
   * Asks the person in front of the computer, in a dialog of the operating system. The window can’t
   * answer it, and neither can the chat, the voice, the hands or anything that an AI model writes.
   */
  approve: (question: ApprovalQuestion) => Promise<boolean>
  /**
   * Throws when the plan has no real machines. It guards setting one up and starting it, and nothing else:
   * watching, pausing, going on, stopping and removing have to work whatever someone pays.
   */
  requireMachines: () => void
  now: () => Date
  link?: (tools: LinkTools) => Link
}

export interface PrepareInput {
  machine: string
  name: string
  recipe: Recipe
  stl: Uint8Array
}
export interface StartInput {
  machine: string
  /** A prepared file, or the name of a program on a robot. */
  job?: string | undefined
  program?: string | undefined
  checks: StartCheck[]
}
export type MachineAction = 'pause' | 'resume' | 'stop' | 'press' | 'release'

export interface Forge {
  data: () => ForgeData
  add: (draft: MachineDraft) => Promise<ForgeData>
  change: (id: string, draft: MachineDraft) => Promise<ForgeData>
  remove: (id: string) => Promise<ForgeData>
  /** Takes the key or password from the clipboard and tries it. */
  connect: (id: string) => Promise<ForgeData>
  /** Asks OctoPrint’s owner for access, in OctoPrint itself. */
  ask: (id: string) => Promise<ForgeData>
  cancelAsk: () => void
  forget: (id: string) => Promise<ForgeData>
  statuses: () => Promise<MachineStatus[]>
  printers: () => Promise<SlicerPrinter[]>
  choices: (printer: string) => Promise<SlicerChoices>
  prepare: (input: PrepareInput) => Promise<ForgeData>
  cancelPrepare: () => void
  open: (machine: string, name: string, file: Uint8Array) => Promise<ForgeData>
  path: (job: string) => Promise<ToolPath>
  file: (job: string) => Promise<Uint8Array<ArrayBuffer>>
  removeJob: (job: string) => Promise<ForgeData>
  start: (input: StartInput) => Promise<ForgeData>
  act: (id: string, action: MachineAction) => Promise<ForgeData>
  setPace: (id: string, pace: number) => void
  findCamera: (id: string) => Promise<string>
  /** The user allows exactly this address, or none with an empty one. */
  allowCamera: (id: string, address: string) => Promise<ForgeData>
  picture: (id: string) => Promise<Uint8Array<ArrayBuffer>>
  cancelAll: () => void
}

/** An answer given long after the question may be about a different situation. */
const APPROVAL_LASTS_MS = 2 * 60_000

const PATIENCE_MS = 1000

const createLink = (tools: LinkTools): Link => {
  switch (tools.machine.link) {
    case 'octoprint':
      return createOctoPrint(tools)
    case 'prusalink':
      return createPrusaLink(tools)
    case 'moonraker':
      return createMoonraker(tools)
    case 'duet':
      return createDuet(tools)
    case 'robot':
      return createRobot(tools)
    case 'simulated':
      throw new Error('A simulated machine has no link')
  }
}

const plain = (text: string, longest = 60): string => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, longest)
/** The name on the machine. Letters, digits and dashes only, because it ends up in addresses and commands. */
const safeName = ({ name, sha256: sum }: ForgeJob): string =>
  `jay-${name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).toLowerCase() || 'job'}-${sum.slice(0, 8)}.gcode`

function describe(recipe: Recipe): { material: string; settings: string } {
  switch (recipe.make) {
    case 'slice':
      return { material: recipe.material, settings: `${recipe.quality}, ${recipe.infill}% infill, ${recipe.supports ? 'with' : 'no'} supports, plate: ${PLATE_NAMES[recipe.plate]}` }
    case 'layers':
      return { material: recipe.material, settings: `${recipe.layer} mm layers, ${recipe.infill}% infill` }
    case 'laser':
      return { material: `${recipe.material}, ${recipe.thickness} mm`, settings: `${recipe.power}% power, ${recipe.speed} mm/min, ${recipe.passes} ${recipe.passes === 1 ? 'pass' : 'passes'}` }
    case 'mill':
      return { material: recipe.material, settings: `${recipe.tool} mm ${recipe.tip} end mill, ${recipe.down} mm per pass, ${recipe.feed} mm/min, ${recipe.spindle} rpm` }
    case 'carry':
      return { material: '', settings: `From ${recipe.fromX}, ${recipe.fromY} to ${recipe.toX}, ${recipe.toY}` }
  }
}

export function createForge(options: ForgeOptions): Forge {
  const { store, vault, http, clipboard, compute, slicer, approve, requireMachines, now } = options
  const { data } = store
  const links = new Map<string, Link>()
  const simulators = new Map<string, Simulator>()
  const looking = new Map<string, Promise<MachineStatus>>()
  const known = new Map<string, MachineStatus>()
  /** Machines with a question open or a file on its way. Two at once could start two jobs. */
  const starting = new Set<string>()
  let preparing: AbortController | null = null
  let asking: AbortController | null = null
  let lastPath: { id: string; path: ToolPath } | null = null

  for (const machine of data.machines) machine.secret = vault.has(machine.id)

  const machineById = (id: string): Machine => {
    const machine = data.machines.find((entry) => entry.id === id)
    if (!machine) throw new ForgeError('This machine isn’t in JAY any more.')
    return machine
  }
  const jobById = (id: string): ForgeJob => {
    const job = data.jobs.find((entry) => entry.id === id)
    if (!job) throw new ForgeError('This file isn’t in JAY any more. Make it again.')
    return job
  }
  const simulatorOf = (machine: Machine): Simulator => {
    const known = simulators.get(machine.id) ?? createSimulator(machine, () => now().getTime())
    simulators.set(machine.id, known)
    return known
  }
  const linkOf = (machine: Machine): Link => {
    const known = links.get(machine.id) ?? (options.link ?? createLink)({ machine, http, secret: () => vault.get(machine.id) })
    links.set(machine.id, known)
    return known
  }
  const look = async (machine: Machine): Promise<MachineStatus> => {
    const status = await ask(machine)
    known.set(machine.id, status)
    return status
  }
  const ask = async (machine: Machine): Promise<MachineStatus> => {
    if (machine.link === 'simulated') return { id: machine.id, ...simulatorOf(machine).status() }
    try {
      return { id: machine.id, simulation: null, ...(await linkOf(machine).status()) }
    } catch (error) {
      if (!(error instanceof ForgeError)) throw error
      return { id: machine.id, simulation: null, ...report('offline', error.message) }
    }
  }
  const write = (machine: Machine, job: string, sum: string, event: ForgeEntry['event']): Promise<void> =>
    store.log({ at: now().toISOString(), machine: machine.name, job, sha256: sum.slice(0, 12), event, simulated: machine.link === 'simulated' })

  /** Forgets what was known about a machine. A key and a camera permission belong to one address. */
  const reset = async (id: string): Promise<void> => {
    links.delete(id)
    simulators.delete(id)
    await vault.remove(id)
  }
  const settle = (draft: MachineDraft): Omit<Machine, 'id' | 'camera' | 'secret'> => {
    const machine = machineOf(draft)
    if (machine.link === 'simulated') return { ...machine, address: '' }
    const url = parseAddress(machine.address)
    if (!machine.address.trim()) throw new ForgeError('Enter the machine’s address.')
    return { ...machine, address: `${url.origin}${url.pathname}`.replace(/\/+$/, '') }
  }
  const quiet = (id: string): void => {
    if (starting.has(id)) throw new ForgeError('JAY is about to start this machine. Answer that first.')
  }

  const keep = async (machine: Machine, name: string, file: Uint8Array, reading: Reading, rest: Pick<ForgeJob, 'origin' | 'simulationOnly' | 'material' | 'model' | 'settings'>): Promise<ForgeData> => {
    const job: ForgeJob = {
      id: randomUUID(),
      name: plain(name) || 'Untitled',
      machine: machine.id,
      created: now().toISOString(),
      ...rest,
      bytes: file.length,
      sha256: sha256(file),
      facts: reading.facts,
      findings: reading.findings
    }
    await store.addJob(job, file)
    lastPath = { id: job.id, path: reading.path }
    return data
  }
  const pathOf = async (job: ForgeJob): Promise<ToolPath> => {
    if (lastPath?.id !== job.id) {
      const { path } = await compute({ do: 'read', kind: machineById(job.machine).kind, file: await store.readJob(job) })
      lastPath = { id: job.id, path }
    }
    return lastPath.path
  }

  const expectState = async (machine: Machine, wanted: MachineStatus['state']): Promise<void> => {
    const { state, message } = await look(machine)
    if (state === wanted) return
    const reasons: Record<MachineStatus['state'], string> = {
      offline: 'The machine can’t be reached.',
      idle: 'The machine isn’t working on anything.',
      busy: 'The machine is busy.',
      running: 'The machine is still working.',
      paused: 'The machine still has a paused job.',
      attention: 'The machine needs someone first.',
      fault: 'The machine has stopped for safety. Find out why and clear it at the machine. JAY can’t do that.'
    }
    throw new ForgeError([reasons[state], message].filter(Boolean).join(' '))
  }
  /** The one place where a real machine gets permission to move. */
  const askPerson = async (machine: Machine, question: ApprovalQuestion, job: string, sum: string): Promise<void> => {
    const since = now().getTime()
    const yes = await approve(question)
    const late = now().getTime() - since > APPROVAL_LASTS_MS
    await write(machine, job, sum, yes && !late ? 'approved' : 'declined')
    if (!yes) throw new ForgeError('Nothing was started.')
    if (late) throw new ForgeError('The question was open for more than two minutes, so the answer doesn’t count any more. Look at the machine and start again.')
  }
  const where = ({ name, link, address }: Machine): string => `Machine: ${name} (${LINK_INFO[link].name}, ${address.replace(/^https?:\/\//, '')})`

  const startReal = async (machine: Machine, { job: jobId, program, checks }: StartInput): Promise<void> => {
    requireMachines()
    if (!START_CHECK_IDS.every((check) => checks.includes(check))) throw new ForgeError('Confirm every point of the list first.')
    const robot = machine.link === 'robot'
    if (robot && !isRobotProgram(program)) throw new ForgeError('Enter the name of a program on the robot, such as parts/sorting.urp')
    const job = robot ? null : jobById(jobId ?? '')
    const verify = async (): Promise<Uint8Array> => {
      if (!job) return new Uint8Array()
      const stop = checkJob(job, machine).find(({ level }) => level === 'stop')
      if (stop) throw new ForgeError(stop.text)
      return store.readJob(job)
    }
    await verify()
    await expectState(machine, 'idle')
    const title = job?.name ?? program ?? ''
    const sum = job?.sha256 ?? ''
    const setup = JSON.stringify(machine)
    const look = job ? checkJob(job, machine).filter(({ level }) => level === 'look').map(({ text }: Finding) => `• ${text}`) : []
    await askPerson(
      machine,
      {
        title: `Start ${machine.name} now?`,
        detail: [
          where(machine),
          job ? `File: ${job.name}, checksum ${sum.slice(0, 12)}` : `Program on the robot: ${title}. JAY can’t see what it does.`,
          ...(job
            ? [
                `Size of the model: ${job.model ? sizeText(job.model) : 'unknown, the file was opened'}`,
                `Material: ${job.material || 'not given'}`,
                ...(job.settings ? [`Settings: ${job.settings}`] : [])
              ]
            : []),
          ...(look.length > 0 ? ['', 'Look at this first:', ...look] : []),
          '',
          'You confirmed:',
          ...START_CHECK_IDS.map((check) => `• ${START_CHECKS[check]}`),
          '',
          'The machine will heat up or move. JAY can’t see what is around it.'
        ].join('\n'),
        yes: 'Start the machine'
      },
      title,
      sum
    )
    // Everything again, because time has passed while the question was open.
    if (JSON.stringify(data.machines.find(({ id }) => id === machine.id)) !== setup) throw new ForgeError('The machine’s settings changed in the meantime. Start again.')
    const file = await verify()
    await expectState(machine, 'idle')
    try {
      await linkOf(machine).start({ name: job ? safeName(job) : title, file })
    } catch (error) {
      await write(machine, title, sum, 'failed')
      throw error
    }
    await write(machine, title, sum, 'started')
  }

  const startSimulated = async (machine: Machine, jobId: string): Promise<void> => {
    const job = jobById(jobId)
    const stop = checkJob(job, machine).find(({ level }) => level === 'stop')
    if (stop) throw new ForgeError(stop.text)
    await expectState(machine, 'idle')
    simulatorOf(machine).start(job.id, job.name, job.facts, await pathOf(job))
    await write(machine, job.name, job.sha256, 'started')
  }

  return {
    data: () => data,
    async add(draft) {
      if (draft.link !== 'simulated') requireMachines()
      if (data.machines.length >= 50) throw new ForgeError('JAY keeps up to 50 machines.')
      data.machines = [...data.machines, { id: randomUUID(), ...settle(draft), camera: { address: '', allowed: false }, secret: false }]
      await store.saveMachines()
      return data
    },
    async change(id, draft) {
      quiet(id)
      const before = machineById(id)
      const next = settle(draft)
      if (next.kind !== before.kind || next.link !== before.link) throw new ForgeError('Add it as a new machine instead.')
      const moved = next.address !== before.address || next.user !== before.user
      looking.delete(id)
      known.delete(id)
      if (moved) await reset(id)
      else links.delete(id)
      data.machines = data.machines.map((entry) =>
        entry.id === id ? { id, ...next, camera: moved ? { address: '', allowed: false } : before.camera, secret: vault.has(id) } : entry
      )
      await store.saveMachines()
      return data
    },
    async remove(id) {
      quiet(id)
      machineById(id)
      await reset(id)
      data.machines = data.machines.filter((entry) => entry.id !== id)
      await store.saveMachines()
      for (const job of data.jobs.filter(({ machine }) => machine === id)) await store.removeJob(job.id)
      return data
    },
    async connect(id) {
      requireMachines()
      const machine = machineById(id)
      if (LINK_INFO[machine.link].secret === 'none') throw new ForgeError('This machine needs no key.')
      const secret = (await clipboard.read()).trim()
      if (!secret) throw new ForgeError('Copy the key or password first, then press Connect.')
      if (secret.length > 200 || /[\p{Cc}\s]/u.test(secret)) throw new ForgeError('What you copied doesn’t look like a key or password.')
      await vault.set(id, secret)
      links.delete(id)
      const { state, message } = await look(machine)
      if (state === 'offline' && /key or password|refused the password|kind of sign-in/.test(message)) {
        await vault.remove(id)
        machine.secret = false
        throw new ForgeError(message)
      }
      machine.secret = true
      await clipboard.clear(secret)
      return data
    },
    async ask(id) {
      requireMachines()
      const machine = machineById(id)
      if (machine.link !== 'octoprint') throw new ForgeError('Only OctoPrint can be asked for access.')
      asking?.abort()
      const control = new AbortController()
      asking = control
      try {
        const key = await askOctoPrint(machine.address, http, control.signal)
        if (machineById(id).address !== machine.address) throw new ForgeError('The address changed in the meantime. Ask again.')
        await vault.set(id, key)
        links.delete(id)
        machine.secret = true
        return data
      } finally {
        if (asking === control) asking = null
      }
    },
    cancelAsk: () => asking?.abort(),
    async forget(id) {
      await vault.remove(id)
      links.delete(id)
      machineById(id).secret = false
      return data
    },
    statuses: () =>
      Promise.all(
        data.machines.map((machine) => {
          // A slow machine is asked once, however often the window wants to know.
          const next = looking.get(machine.id) ?? look(machine).finally(() => looking.delete(machine.id))
          looking.set(machine.id, next)
          // One that doesn’t answer mustn’t hold up the others.
          const before = known.get(machine.id) ?? { id: machine.id, simulation: null, ...report('offline', 'Looking for it') }
          return Promise.race([next, new Promise<MachineStatus>((resolve) => setTimeout(resolve, PATIENCE_MS, before))])
        })
      ),
    printers: () => slicer.presets.printers(),
    choices: (printer) => slicer.presets.choices(printer),
    async prepare({ machine: id, name, recipe, stl }) {
      const machine = machineById(id)
      if (!RECIPES_FOR[machine.kind].includes(recipe.make)) throw new ForgeError('This machine can’t do that.')
      if (preparing) throw new ForgeError('JAY is still making another file.')
      const control = new AbortController()
      preparing = control
      try {
        const rest = describe(recipe)
        if (recipe.make === 'slice') {
          requireMachines()
          if (!machine.preset) throw new ForgeError('Pick the printer’s preset first.')
          const model = await compute({ do: 'size', stl })
          const settings = await slicer.presets.settings(machine.preset, recipe)
          const file = await slicer.slice(await slicer.command(), { stl, settings }, control.signal)
          const reading = await compute({ do: 'read', kind: machine.kind, file })
          return await keep(machine, name, file, reading, { ...rest, origin: 'orcaslicer', simulationOnly: false, model })
        }
        const { file, model, reading } = await compute({ do: 'write', recipe, machine, stl })
        if (control.signal.aborted) throw new ForgeError('Stopped.')
        return await keep(machine, name, file, reading, { ...rest, origin: 'jay', simulationOnly: recipe.make === 'layers' || recipe.make === 'carry', model })
      } finally {
        preparing = null
      }
    },
    cancelPrepare: () => preparing?.abort(),
    async open(id, name, file) {
      const machine = machineById(id)
      if (machine.kind === 'arm') throw new ForgeError('An arm runs programs that are already on it.')
      const reading = await compute({ do: 'read', kind: machine.kind, file })
      return keep(machine, name.replace(/\.[^.]{1,8}$/, ''), file, reading, { origin: 'opened', simulationOnly: false, material: '', model: null, settings: '' })
    },
    path: (id) => pathOf(jobById(id)),
    file: (id) => store.readJob(jobById(id)),
    async removeJob(id) {
      quiet(jobById(id).machine)
      await store.removeJob(id)
      if (lastPath?.id === id) lastPath = null
      return data
    },
    async start(input) {
      const machine = machineById(input.machine)
      quiet(machine.id)
      starting.add(machine.id)
      try {
        if (machine.link === 'simulated') await startSimulated(machine, input.job ?? '')
        else await startReal(machine, input)
        return data
      } finally {
        starting.delete(machine.id)
      }
    },
    async act(id, action) {
      const machine = machineById(id)
      if (machine.link === 'simulated') {
        const simulator = simulatorOf(machine)
        const name = simulator.status().work?.name ?? ''
        simulator[action]()
        // Pressing the emergency stop ends the job as well.
        const event = ({ pause: 'paused', resume: 'resumed', stop: 'stopped', press: name ? 'stopped' : null, release: null } as const)[action]
        if (event) await write(machine, name, '', event)
        return data
      }
      if (action === 'press' || action === 'release') throw new ForgeError('JAY can’t press or release a real emergency stop. Use the one on the machine.')
      if (action !== 'resume') {
        // Sent at once. A machine that answers slowly mustn’t keep a stop waiting for the name of its job.
        const job = known.get(id)?.work?.name ?? ''
        try {
          await linkOf(machine)[action]()
        } catch (error) {
          await write(machine, job, '', 'failed')
          if (!(error instanceof ForgeError)) throw error
          throw new ForgeError(`${machine.name} didn’t confirm that it ${action === 'stop' ? 'stopped' : 'paused'}. Use the stop on the machine itself. (${error.message})`)
        }
        await write(machine, job, '', action === 'stop' ? 'stopped' : 'paused')
        return data
      }
      const name = (await look(machine)).work?.name ?? ''
      // Going on moves the machine again, so it needs the same yes as a start.
      quiet(id)
      starting.add(id)
      try {
        await expectState(machine, 'paused')
        await askPerson(
          machine,
          { title: `Let ${machine.name} go on?`, detail: [where(machine), `Job: ${name || 'unknown'}`, '', 'The machine will move again. Make sure nobody is reaching into it.'].join('\n'), yes: 'Go on' },
          name,
          ''
        )
        await expectState(machine, 'paused')
        await linkOf(machine).resume()
      } finally {
        starting.delete(id)
      }
      await write(machine, name, '', 'resumed')
      return data
    },
    setPace(id, pace) {
      const machine = machineById(id)
      if (machine.link !== 'simulated' || !PACES.some((entry) => entry === pace)) throw new ForgeError('Only simulated machines can run faster.')
      simulatorOf(machine).setPace(pace)
    },
    async findCamera(id) {
      const machine = machineById(id)
      if (machine.link === 'simulated') throw new ForgeError('A simulated machine has no camera.')
      const address = await linkOf(machine).camera()
      if (!address) throw new ForgeError('The machine doesn’t name a camera. You can enter the address of one yourself.')
      return parseAddress(address).href
    },
    async allowCamera(id, address) {
      const machine = machineById(id)
      machine.camera = address ? { address: parseAddress(address).href, allowed: true } : { ...machine.camera, allowed: false }
      await store.saveMachines()
      return data
    },
    async picture(id) {
      const machine = machineById(id)
      const { address, allowed } = machine.camera
      if (!allowed || !address) throw new ForgeError('You haven’t allowed this camera.')
      const link = machine.link === 'simulated' ? null : linkOf(machine)
      const own = link?.picture && new URL(address).origin === new URL(machine.address).origin ? link.picture : undefined
      return takePicture(address, http, own)
    },
    cancelAll() {
      preparing?.abort()
      asking?.abort()
    }
  }
}
