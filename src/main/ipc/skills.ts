import type { BrowserWindow } from 'electron'
import type { CouncilSeating } from '@shared/council'
import type { WorkReply } from '@shared/engineering'
import { isRecord, Refusal } from '@shared/fields'
import { IPC } from '@shared/ipc'
import { SKILL_LIMITS, type EditRequest, type InputValue, type InventRequest, type RunRequest, type SkillChange } from '@shared/skills'
import { PlanError } from '../plan/plan'
import type { SkillsDesk } from '../skills/desk'
import { SkillError } from '../skills/error'
import { parseCouncilSeating, parseModelName } from './validate'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

const fail = (what: string): never => {
  throw new TypeError(`Invalid ${what}`)
}
const parseId = (value: unknown): string => (typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value) ? value : fail('id'))
const parseText = (value: unknown, most: number): string => (typeof value === 'string' && value.trim() !== '' && value.length <= most ? value : fail('text'))
const parseList = (value: unknown, most: number): string[] => (Array.isArray(value) && value.length <= most ? value.map((entry) => parseText(entry, 300)) : fail('list'))

export function parseInvent(value: unknown): InventRequest {
  if (!isRecord(value)) return fail('request')
  return {
    request: parseText(value['request'], SKILL_LIMITS.request).trim(),
    skill: value['skill'] === null ? null : parseId(value['skill']),
    model: parseModelName(value['model']),
    council: value['council'] === null ? null : (parseCouncilSeating(value['council']) satisfies CouncilSeating),
    packages: value['packages'] === true,
    anyway: value['anyway'] === true
  }
}
export function parseEdit(value: unknown): EditRequest {
  if (!isRecord(value) || !isRecord(value['from'])) return fail('change')
  const { from } = value
  return {
    from: 'skill' in from ? { skill: parseId(from['skill']) } : { invention: parseId(from['invention']) },
    source: parseText(value['source'], SKILL_LIMITS.source),
    tests: parseText(value['tests'], SKILL_LIMITS.source),
    packages: parseList(value['packages'], SKILL_LIMITS.packages),
    sites: parseList(value['sites'], SKILL_LIMITS.sites)
  }
}
export function parseSkillChange(value: unknown): SkillChange {
  if (!isRecord(value)) return fail('change')
  const { type, n } = value
  const id = parseId(value['id'])
  if (type === 'remove') return { type, id }
  if (type === 'on') return { type, id, on: value['on'] === true }
  if (type === 'version' && typeof n === 'number' && Number.isSafeInteger(n)) return { type, id, n }
  return fail('change')
}
export function parseRun(value: unknown): RunRequest {
  if (!isRecord(value) || !isRecord(value['what']) || !isRecord(value['inputs'])) return fail('run')
  const { what } = value
  const inputs = Object.entries(value['inputs'])
  if (inputs.length > SKILL_LIMITS.inputs) return fail('inputs')
  return {
    what: 'skill' in what ? { skill: parseId(what['skill']) } : { invention: parseId(what['invention']) },
    // Which of them the skill has, and what they may be, is checked against its card.
    inputs: Object.fromEntries(inputs.map(([name, entry]): [string, InputValue] => (['string', 'number', 'boolean'].includes(typeof entry) ? [name, entry as InputValue] : fail('input'))))
  }
}

async function reply<T>(run: () => T | Promise<T>): Promise<WorkReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (error instanceof SkillError || error instanceof PlanError) return { ok: false, message: error.message }
    if (error instanceof Refusal) return { ok: false, message: `${error.message}.` }
    throw error
  }
}
const nothing = async (work: Promise<void>): Promise<null> => {
  await work
  return null
}

export function registerSkills(handle: Handle, desk: SkillsDesk, requireSeats: (count: number) => void): void {
  handle(IPC.skillsState, () => desk.state())
  handle(IPC.skillsInvent, (_, input) => reply(() => {
    const request = parseInvent(input)
    if (request.council) requireSeats(request.council.members.length)
    return desk.invent(request)
  }))
  handle(IPC.skillsEdit, (_, input) => reply(() => desk.edit(parseEdit(input))))
  handle(IPC.skillsUpdate, (_, input) => reply(() => desk.update(parseId(input))))
  handle(IPC.skillsUpdates, (_, input) => reply(() => desk.updates(parseId(input))))
  handle(IPC.skillsStop, () => desk.stop())
  handle(IPC.skillsDiscard, (_, input) => reply(() => nothing(desk.discard(parseId(input)))))
  handle(IPC.skillsInstall, (_, input) => reply(() => desk.install(parseId(input))))
  handle(IPC.skillsChange, (_, input) => reply(() => desk.change(parseSkillChange(input))))
  handle(IPC.skillsRun, (_, input) => reply(() => desk.run(parseRun(input))))
  handle(IPC.skillsPick, () => reply(() => desk.pick()))
  handle(IPC.skillsSave, (_, input) => reply(() => desk.save(parseId(input))))
}
