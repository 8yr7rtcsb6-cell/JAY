import { writeFile } from 'node:fs/promises'
import { dialog, type BrowserWindow } from 'electron'
import type { WorkReply } from '@shared/engineering'
import { isRecord } from '@shared/fields'
import { IPC } from '@shared/ipc'
import { ULTRON_LIMITS, type InvestigateRequest, type Problem, type RecoveryNote, type WindowReport } from '@shared/ultron'
import type { Guard } from '../../../launcher/guard.cjs'
import { PlanError } from '../plan/plan'
import type { UltronDesk } from '../ultron/desk'
import { UltronError } from '../ultron/error'
import type { Recorder } from '../ultron/recorder'
import { parseCouncilSeating, parseModelName } from './validate'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

const fail = (what: string): never => {
  throw new TypeError(`Invalid ${what}`)
}
const parseId = (value: unknown): string => (typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value) ? value : fail('id'))
export function parseInvestigate(value: unknown): InvestigateRequest {
  if (!isRecord(value)) return fail('request')
  const { problem, words, council } = value
  if (typeof words !== 'string' || words.length > ULTRON_LIMITS.words) return fail('text')
  return { problem: problem === null ? null : parseId(problem), words: words.trim(), model: parseModelName(value['model']), council: council === null ? null : parseCouncilSeating(council) }
}
export function parseReport(value: unknown): WindowReport {
  if (!isRecord(value)) return fail('report')
  const { kind, message, stack } = value
  if ((kind !== 'window' && kind !== 'view') || typeof message !== 'string' || typeof stack !== 'string') return fail('report')
  return { kind, message: message.slice(0, 2000), stack: stack.slice(0, 8000) }
}
export function parseMark(value: unknown): { id: string; state: Problem['state'] } {
  if (!isRecord(value)) return fail('mark')
  const { state } = value
  return state === 'open' || state === 'fixed' || state === 'ignored' ? { id: parseId(value['id']), state } : fail('mark')
}

async function reply<T>(run: () => T | Promise<T>): Promise<WorkReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (error instanceof UltronError || error instanceof PlanError) return { ok: false, message: error.message }
    throw error
  }
}

/** What works for everybody, also before anyone has signed in: saying that something broke, and what JAY did about it. */
export function registerRecovery({ handle, listen }: { handle: Handle; listen: Handle }, { recorder, guard, onReady }: { recorder: Recorder; guard: Guard; onReady: () => void }): void {
  listen(IPC.ultronFault, (_, input) => recorder.note(parseReport(input)))
  handle(IPC.ultronReady, () => onReady())
  handle(IPC.ultronNote, (): RecoveryNote | null => {
    const { last } = guard.state()
    return last && { what: last.what, at: last.at, from: last.from ?? null }
  })
  handle(IPC.ultronSeen, () => guard.seen())
}

/** For administrators. The desk checks the role every time, and asks in a system dialog before code runs or changes. */
export function registerUltron(handle: Handle, desk: UltronDesk, isAdmin: () => boolean, requireSeats: (count: number) => void): void {
  const mine = <T>(run: () => T | Promise<T>): Promise<WorkReply<T>> =>
    reply(() => {
      if (!isAdmin()) throw new UltronError('Only an administrator of JAY can do that.')
      return run()
    })
  handle(IPC.ultronState, () => mine(() => desk.state()))
  handle(IPC.ultronInvestigate, (_, input) => mine(() => {
    const request = parseInvestigate(input)
    if (request.council) requireSeats(request.council.members.length)
    return desk.investigate(request)
  }))
  handle(IPC.ultronStop, () => mine(() => desk.stop()))
  handle(IPC.ultronTest, (_, input) => mine(() => desk.test(parseId(input))))
  handle(IPC.ultronInstall, (_, input) => mine(() => desk.install(parseId(input))))
  handle(IPC.ultronUndo, (_, input) => mine(() => desk.undo(parseId(input))))
  handle(IPC.ultronDecline, (_, input) => mine(() => desk.decline(parseId(input))))
  handle(IPC.ultronRestore, () => mine(() => desk.restore()))
  handle(IPC.ultronRestart, () => mine(() => desk.restart()))
  handle(IPC.ultronMark, (_, input) => mine(() => {
    const { id, state } = parseMark(input)
    return desk.mark(id, state)
  }))
  handle(IPC.ultronForget, () => mine(() => desk.forget()))
  handle(IPC.ultronReport, (_, input) => mine(() => desk.report(parseId(input))))
  handle(IPC.ultronSave, (window, input) => mine(async () => {
    const { name, text } = desk.report(parseId(input))
    const { filePath } = await dialog.showSaveDialog(window, { title: 'Save the report', defaultPath: `${name}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] })
    if (!filePath) return false
    await writeFile(filePath, text)
    return true
  }))
}
