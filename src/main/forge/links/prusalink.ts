import { randomBytes } from 'node:crypto'
import { ForgeError } from '../gcode'
import { digest, type HttpAnswer, type HttpRequest } from '../http'
import type { MachineState } from '@shared/forge'
import { expectOk, inner, jsonOf, lineOf, numberOr, report, temperature, type Link, type LinkTools } from './types'

const STATES: Record<string, MachineState> = {
  IDLE: 'idle', READY: 'idle', FINISHED: 'idle', STOPPED: 'idle', BUSY: 'busy', PRINTING: 'running', PAUSED: 'paused', ATTENTION: 'attention', ERROR: 'fault'
}

/** PrusaLink: https://github.com/prusa3d/Prusa-Link-Web/blob/master/spec/openapi.yaml */
export function createPrusaLink({ machine, http, secret }: LinkTools): Link {
  const call = async (path: string, request: HttpRequest = {}): Promise<HttpAnswer> => {
    const password = await secret()
    if (password === null) throw new ForgeError('JAY needs the printer’s password. It is on the printer, under Settings, Network, PrusaLink.')
    const url = new URL(path, `${machine.address}/`)
    // Asked without the file first, so a large one isn’t sent twice.
    const first = await http(url, request.body === undefined ? request : { ...request, method: 'GET', body: undefined, headers: {} } as HttpRequest)
    if (first.status !== 401) return request.body === undefined ? first : http(url, request)
    const answer = digest(String(first.headers['www-authenticate'] ?? ''), {
      method: request.method ?? 'GET',
      path: url.pathname + url.search,
      user: machine.user || 'maker',
      password,
      nonce: randomBytes(8).toString('hex')
    })
    if (!answer) throw new ForgeError('The printer asks for a kind of sign-in that JAY doesn’t know.')
    return http(url, { ...request, headers: { ...request.headers, Authorization: answer } })
  }
  const seen = async (): Promise<Record<string, unknown>> => {
    const answer = await call('api/v1/status')
    expectOk(answer)
    return jsonOf(answer)
  }
  const onJob = async (method: 'PUT' | 'DELETE', action: string): Promise<void> => {
    const id = inner(await seen(), 'job')['id']
    if (typeof id !== 'number') throw new ForgeError('The printer isn’t working on anything.')
    expectOk(await call(`api/v1/job/${id}${action}`, { method }))
  }

  return {
    async status() {
      const status = await seen()
      const printer = inner(status, 'printer')
      const job = inner(status, 'job')
      const said = lineOf(printer['state']).toUpperCase()
      const state = STATES[said] ?? 'busy'
      const working = state === 'running' || state === 'paused' || ((state === 'attention' || state === 'busy') && typeof job['id'] === 'number')
      let name = ''
      if (working) {
        const answer = await call('api/v1/job')
        if (answer.status === 200) name = lineOf(inner(jsonOf(answer), 'file')['display_name'])
      }
      return report(state, state === 'attention' ? 'The printer is waiting for someone. Look at its screen.' : lineOf(inner(printer, 'status_printer')['message']).replace(/^OK$/i, ''), {
        temperatures: [
          ...temperature('Nozzle', printer['temp_nozzle'], printer['target_nozzle']),
          ...temperature('Bed', printer['temp_bed'], printer['target_bed'])
        ],
        work: working
          ? {
              name,
              progress: typeof job['progress'] === 'number' ? job['progress'] / 100 : null,
              elapsed: numberOr(job['time_printing'], null),
              left: numberOr(job['time_remaining'], null)
            }
          : null
      })
    },
    async start({ name, file }) {
      const answer = await call('api/v1/storage')
      expectOk(answer)
      const list = jsonOf(answer)['storage_list']
      const place = (Array.isArray(list) ? list : []).map((entry) => inner(entry)).find((entry) => entry['available'] !== false && entry['read_only'] !== true)
      const folder = lineOf(place?.['path'])
      if (!/^\/[\w-]+$/.test(folder)) throw new ForgeError('The printer has nowhere to put the file. Is there a USB drive in it?')
      const path = `api/v1/files${folder}/${name}`
      expectOk(
        await call(path, {
          method: 'PUT',
          body: file,
          seconds: 600,
          headers: { 'Content-Type': 'application/octet-stream', 'Print-After-Upload': '?0', Overwrite: '?1' }
        })
      )
      const stored = await call(path)
      expectOk(stored)
      if (numberOr(jsonOf(stored)['size'], file.length) !== file.length) {
        throw new ForgeError('The file on the printer isn’t the one you approved, so JAY didn’t start it.')
      }
      expectOk(await call(path, { method: 'POST' }), 'The printer isn’t ready. Clear its bed and its screen, then try again.')
    },
    pause: () => onJob('PUT', '/pause'),
    resume: () => onJob('PUT', '/resume'),
    stop: () => onJob('DELETE', ''),
    picture: (address) => call(address.pathname + address.search),
    async camera() {
      const answer = await call('api/v1/cameras/snap')
      return answer.status === 200 ? new URL('api/v1/cameras/snap', `${machine.address}/`).href : null
    }
  }
}
