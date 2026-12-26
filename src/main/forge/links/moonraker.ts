import { createHash } from 'node:crypto'
import type { MachineState } from '@shared/forge'
import { ForgeError } from '../gcode'
import { formOf, type HttpAnswer, type HttpRequest } from '../http'
import { expectOk, inner, jsonOf, lineOf, numberOr, report, seenFromHere, temperature, type Link, type LinkTools } from './types'

const STATES: Record<string, MachineState> = {
  standby: 'idle', complete: 'idle', cancelled: 'idle', printing: 'running', paused: 'paused', error: 'idle'
}

/** Moonraker, the usual server for Klipper: https://moonraker.readthedocs.io/en/latest/external_api/introduction/ */
export function createMoonraker({ machine, http, secret }: LinkTools): Link {
  const call = async (path: string, request: HttpRequest = {}): Promise<HttpAnswer> => {
    const key = await secret()
    return http(new URL(path, `${machine.address}/`), { ...request, headers: { ...request.headers, ...(key === null ? {} : { 'X-Api-Key': key }) } })
  }
  const post = async (path: string): Promise<void> =>
    expectOk(await call(path, { method: 'POST', body: '', seconds: 60 }), 'Klipper isn’t ready for this. Look at the printer.')

  return {
    async status() {
      const host = await call('server/info')
      expectOk(host)
      if (inner(jsonOf(host), 'result')['klippy_connected'] !== true) return report('offline', 'Moonraker is running, but Klipper isn’t.')
      const answer = await call('printer/objects/query?webhooks&print_stats&virtual_sdcard&extruder=temperature,target&heater_bed=temperature,target')
      expectOk(answer)
      const status = inner(jsonOf(answer), 'result', 'status')
      const hooks = inner(status, 'webhooks')
      const temperatures = [
        ...temperature('Nozzle', inner(status, 'extruder')['temperature'], inner(status, 'extruder')['target']),
        ...temperature('Bed', inner(status, 'heater_bed')['temperature'], inner(status, 'heater_bed')['target'])
      ]
      if (hooks['state'] === 'startup') return report('busy', 'Klipper is starting', { temperatures })
      // After an emergency stop Klipper stays shut down until somebody restarts it. That isn’t for JAY to do.
      if (hooks['state'] !== 'ready') return report('fault', lineOf(hooks['state_message']) || 'Klipper has shut down.', { temperatures })
      const stats = inner(status, 'print_stats')
      const state = STATES[lineOf(stats['state'])] ?? 'busy'
      const progress = numberOr(inner(status, 'virtual_sdcard')['progress'], null)
      const elapsed = numberOr(stats['print_duration'], null)
      return report(state, stats['state'] === 'error' ? lineOf(stats['message']) : '', {
        temperatures,
        work:
          state === 'running' || state === 'paused'
            ? { name: lineOf(stats['filename']), progress, elapsed, left: progress && elapsed !== null && progress > 0.02 ? (elapsed / progress) * (1 - progress) : null }
            : null
      })
    },
    async start({ name, file }) {
      const sum = createHash('sha256').update(file).digest('hex')
      const { type, body } = formOf({ root: 'gcodes', print: 'false', checksum: sum }, name, file)
      // Moonraker compares the checksum itself and answers 422 when the file arrived damaged.
      const answer = await call('server/files/upload', { method: 'POST', headers: { 'Content-Type': type }, body, seconds: 300 })
      if (answer.status === 422) throw new ForgeError('The file arrived damaged, so JAY didn’t start it.')
      expectOk(answer)
      await post(`printer/print/start?filename=${encodeURIComponent(name)}`)
    },
    pause: () => post('printer/print/pause'),
    resume: () => post('printer/print/resume'),
    stop: () => post('printer/print/cancel'),
    async camera() {
      const answer = await call('server/webcams/list')
      expectOk(answer)
      const list = inner(jsonOf(answer), 'result')['webcams']
      const first = (Array.isArray(list) ? list : []).map((entry) => inner(entry)).find((entry) => entry['enabled'] !== false)
      const address = lineOf(first?.['snapshot_url'])
      // A path without a host belongs to the web interface on the usual port, not to Moonraker’s own.
      const base = new URL(machine.address)
      base.port = ''
      return address ? seenFromHere(address, base.href, machine.address) : null
    }
  }
}
