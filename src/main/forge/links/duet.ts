import { crc32 } from 'node:zlib'
import type { MachineState } from '@shared/forge'
import { ForgeError } from '../gcode'
import type { HttpAnswer, HttpRequest } from '../http'
import { expectOk, inner, jsonOf, lineOf, numberOr, report, temperature, type Link, type LinkTools } from './types'

const STATES: Record<string, MachineState> = {
  idle: 'idle', processing: 'running', simulating: 'busy', paused: 'paused', pausing: 'busy', resuming: 'busy', cancelling: 'busy',
  busy: 'busy', changingTool: 'busy', starting: 'busy', updating: 'busy', off: 'attention', halted: 'fault', disconnected: 'offline'
}
const MODES = { printer: 'FFF', cnc: 'CNC', laser: 'Laser' } as const

/** RepRapFirmware’s own requests: https://github.com/Duet3D/RepRapFirmware/wiki/HTTP-requests */
export function createDuet({ machine, http, secret }: LinkTools): Link {
  let session: string | null = null

  const connect = async (): Promise<void> => {
    const url = new URL('rr_connect', `${machine.address}/`)
    url.searchParams.set('password', (await secret()) ?? '')
    url.searchParams.set('sessionKey', 'yes')
    const answer = await http(url)
    expectOk(answer)
    const { err, sessionKey } = jsonOf(answer)
    if (err === 1) throw new ForgeError('The machine refused the password. Copy it and connect again.')
    if (err !== 0) throw new ForgeError('The machine has too many connections. Close another window that shows it.')
    session = typeof sessionKey === 'number' ? String(sessionKey) : ''
  }
  const call = async (path: string, request: HttpRequest = {}): Promise<HttpAnswer> => {
    const send = (): Promise<HttpAnswer> =>
      http(new URL(path, `${machine.address}/`), { ...request, headers: { ...request.headers, ...(session ? { 'X-Session-Key': session } : {}) } })
    if (session === null) await connect()
    const answer = await send()
    if (answer.status !== 401) return answer
    // It forgets everybody who has been quiet for a few seconds.
    await connect()
    return send()
  }
  const model = async (key: string): Promise<Record<string, unknown>> => {
    const answer = await call(`rr_model?key=${key}`)
    expectOk(answer)
    return inner(jsonOf(answer), 'result')
  }
  /** Only the few fixed commands below ever go through here. */
  const say = async (command: 'M25' | 'M24' | 'M0' | `M32 "0:/gcodes/${string}"`): Promise<void> =>
    expectOk(await call(`rr_gcode?gcode=${encodeURIComponent(command)}`))

  return {
    async status() {
      const [state, job, heat] = [await model('state'), await model('job'), await model('heat')]
      const now = STATES[lineOf(state['status'])] ?? 'busy'
      const heaters = Array.isArray(heat['heaters']) ? heat['heaters'].map((entry) => inner(entry)) : []
      const beds = Array.isArray(heat['bedHeaters']) ? heat['bedHeaters'] : []
      const temperatures = heaters.flatMap((heater, index) =>
        temperature(beds.includes(index) ? 'Bed' : `Heater ${index}`, heater['current'], heater['state'] === 'active' ? heater['active'] : 0)
      )
      const [size, position] = [numberOr(inner(job, 'file')['size'], 0), numberOr(job['filePosition'], 0)]
      return report(
        now,
        now === 'fault' ? 'The machine was stopped in an emergency. Clear it at the machine.' : now === 'attention' ? 'The motors have no power. Switch them on at the machine.' : lineOf(state['displayMessage']),
        {
          temperatures,
          work:
            now === 'running' || now === 'paused' || /^(?:paus|resum)ing$/.test(lineOf(state['status']))
              ? {
                  name: lineOf(inner(job, 'file')['fileName']).replace(/^.*\//, ''),
                  progress: size > 0 ? position / size : null,
                  elapsed: numberOr(job['duration'], null),
                  left: numberOr(inner(job, 'timesLeft')['file'], null)
                }
              : null
        }
      )
    },
    async start({ name, file }) {
      if (machine.kind === 'arm') throw new ForgeError('A Duet doesn’t run arms.')
      const mode = lineOf((await model('state'))['machineMode'])
      if (mode !== MODES[machine.kind]) {
        throw new ForgeError(`The machine is set up as ${mode || 'something else'}, and this file is for ${MODES[machine.kind]}. Change that at the machine first.`)
      }
      const sum = crc32(file).toString(16)
      const answer = await call(`rr_upload?name=${encodeURIComponent(`0:/gcodes/${name}`)}&crc32=${sum}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
        seconds: 600
      })
      expectOk(answer)
      if (jsonOf(answer)['err'] !== 0) throw new ForgeError('The file arrived damaged, so JAY didn’t start it.')
      await say(`M32 "0:/gcodes/${name}"`)
    },
    pause: () => say('M25'),
    resume: () => say('M24'),
    async stop() {
      // The firmware only ends a job that is paused.
      const status = lineOf((await model('state'))['status'])
      if (STATES[status] === 'running') await say('M25')
      if (STATES[status] === 'running' || status === 'pausing') {
        for (let left = 40; left > 0 && lineOf((await model('state'))['status']) !== 'paused'; left--) await new Promise((resolve) => setTimeout(resolve, 250))
      }
      await say('M0')
    },
    camera: () => Promise.resolve(null)
  }
}
