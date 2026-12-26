import type { BrowserWindow } from 'electron'
import { canBe, isSite, PERMISSION_IDS, siteOf, websiteFrom, type ComputerChange, type ComputerReply, type FileAction } from '@shared/computer'
import { isRecord, Refusal } from '@shared/fields'
import { IPC } from '@shared/ipc'
import type { ComputerDesk } from '../computer/desk'
import { inWords } from '../computer/error'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

const fail = (what: string): never => {
  throw new TypeError(`Invalid ${what}`)
}
const id = (value: unknown): string => (typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : fail('id'))
const yesOrNo = (value: unknown): boolean => (typeof value === 'boolean' ? value : fail('answer'))

export function parseComputerChange(value: unknown): ComputerChange {
  if (!isRecord(value)) return fail('change')
  const { type } = value
  switch (type) {
    case 'pause':
      return { type, paused: yesOrNo(value['paused']) }
    case 'permission': {
      const permission = PERMISSION_IDS.find((entry) => entry === value['id']) ?? fail('permission')
      const { level } = value
      // Also refuses "allow" where asking is a must, whatever the window says.
      return canBe(permission, level) ? { type, id: permission, level } : fail('level')
    }
    case 'folder':
      return { type, id: id(value['id']), change: yesOrNo(value['change']) }
    case 'add-site': {
      const site = siteOf(websiteFrom(typeof value['site'] === 'string' ? value['site'].slice(0, 500) : ''))
      return { type, site }
    }
    case 'remove-site':
      return isSite(value['site']) ? { type, site: value['site'] } : fail('site')
    case 'approve-app':
    case 'remove-app':
    case 'remove-folder':
    case 'remove-reminder':
    case 'finish-reminder':
    case 'snooze-reminder':
      return { type, id: id(value['id']) }
    default:
      return fail('change')
  }
}
export function parseDecision(value: unknown): { id: string; yes: boolean } {
  return isRecord(value) ? { id: id(value['id']), yes: yesOrNo(value['yes']) } : fail('decision')
}
export function parseFileAction(value: unknown): { ref: string; action: FileAction } {
  if (!isRecord(value) || (value['action'] !== 'open' && value['action'] !== 'show')) return fail('action')
  return { ref: id(value['ref']), action: value['action'] }
}

async function reply<T>(run: () => T | Promise<T>): Promise<ComputerReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    const message = error instanceof Refusal ? `${error.message}.` : inWords(error)
    if (message === null) throw error
    return { ok: false, message }
  }
}
const nothing = async (work: Promise<void>): Promise<null> => {
  await work
  return null
}

export function registerComputer(handle: Handle, desk: ComputerDesk): void {
  handle(IPC.computerState, () => desk.state())
  handle(IPC.computerApps, () => reply(() => desk.installed()))
  handle(IPC.computerChange, (_, input) => reply(() => nothing(desk.change(parseComputerChange(input)))))
  handle(IPC.computerAddFolder, (_, input) => reply(() => desk.addFolder(yesOrNo(input))))
  handle(IPC.computerDecide, (_, input) => {
    const { id: offer, yes } = parseDecision(input)
    return desk.decide(offer, yes)
  })
  handle(IPC.computerAct, (_, input) => reply(() => {
    const { ref, action } = parseFileAction(input)
    return nothing(desk.act(ref, action))
  }))
  handle(IPC.computerPick, () => reply(() => desk.pickDocuments()))
  handle(IPC.computerActivity, () => desk.activity())
  handle(IPC.computerClear, () => reply(() => nothing(desk.clearActivity())))
  handle(IPC.computerUndo, (_, input) => reply(() => nothing(desk.undo(id(input)))))
  handle(IPC.screenSources, () => reply(() => desk.screens()))
  handle(IPC.screenLook, (_, input) => reply(() => desk.look(id(input))))
  handle(IPC.screenShare, (_, input) => reply(() => nothing(desk.share(input === null ? null : id(input)))))
  handle(IPC.screenGlance, () => reply(() => desk.glance()))
}
