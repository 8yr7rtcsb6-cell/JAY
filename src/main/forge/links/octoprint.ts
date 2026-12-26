import { ForgeError } from '../gcode'
import { formOf, type HttpAnswer, type HttpRequest } from '../http'
import { expectOk, inner, jsonOf, lineOf, numberOr, report, seenFromHere, temperature, type Link, type LinkTools } from './types'

/** OctoPrint’s REST API: https://docs.octoprint.org/en/main/api/ */
export function createOctoPrint({ machine, http, secret }: LinkTools): Link {
  const call = async (path: string, request: HttpRequest = {}): Promise<HttpAnswer> => {
    const key = await secret()
    if (key === null) throw new ForgeError('JAY needs access first. Ask OctoPrint for it, or copy an API key and connect.')
    return http(new URL(path, `${machine.address}/`), { ...request, headers: { ...request.headers, 'X-Api-Key': key } })
  }
  const post = (path: string, data: object): Promise<HttpAnswer> =>
    call(path, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } })
  const command = async (data: object): Promise<void> => expectOk(await post('api/job', data))

  return {
    async status() {
      const printer = await call('api/printer?exclude=sd')
      if (printer.status === 409) return report('offline', 'OctoPrint is running, but it isn’t connected to the printer.')
      expectOk(printer)
      const seen = jsonOf(printer)
      const flags = inner(seen, 'state', 'flags')
      const heat = inner(seen, 'temperature')
      const temperatures = Object.entries(heat).flatMap(([name, value]) =>
        /^tool\d$/.test(name) || name === 'bed' || name === 'chamber'
          ? temperature(name === 'tool0' ? 'Nozzle' : name === 'bed' ? 'Bed' : name === 'chamber' ? 'Chamber' : `Nozzle ${Number(name.slice(4)) + 1}`, inner(value)['actual'], inner(value)['target'])
          : []
      )
      if (flags['error'] === true || flags['closedOrError'] === true) {
        return report('fault', lineOf(inner(seen, 'state')['error']) || lineOf(inner(seen, 'state')['text']), { temperatures })
      }
      const printing = ['printing', 'finishing'].some((flag) => flags[flag] === true)
      const paused = flags['paused'] === true
      // It finishes the current move first, and ignores being told to go on until then.
      const between = flags['pausing'] === true ? 'Pausing' : flags['resuming'] === true ? 'Going on' : ''
      if (!printing && !paused && !between) {
        if (flags['cancelling'] === true) return report('busy', 'Stopping', { temperatures })
        return report(flags['ready'] === true ? 'idle' : 'busy', '', { temperatures })
      }
      const answer = await call('api/job')
      expectOk(answer)
      const job = jsonOf(answer)
      const progress = inner(job, 'progress')
      return report(between ? 'busy' : paused ? 'paused' : 'running', between, {
        temperatures,
        work: {
          name: lineOf(inner(job, 'job', 'file')['name']),
          progress: typeof progress['completion'] === 'number' ? progress['completion'] / 100 : null,
          elapsed: numberOr(progress['printTime'], null),
          left: numberOr(progress['printTimeLeft'], null)
        }
      })
    },
    async start({ name, file }) {
      // Uploading, choosing and starting are three steps, so JAY can look at the choice before it starts.
      const { type, body } = formOf({ select: 'false', print: 'false' }, name, file)
      expectOk(await call('api/files/local', { method: 'POST', headers: { 'Content-Type': type }, body, seconds: 300 }))
      expectOk(await post(`api/files/local/${name}`, { command: 'select', print: false }))
      const answer = await call('api/job')
      expectOk(answer)
      const chosen = inner(jsonOf(answer), 'job', 'file')
      if (chosen['name'] !== name || chosen['size'] !== file.length) {
        throw new ForgeError('OctoPrint has a different file ready than the one you approved, so JAY didn’t start it.')
      }
      await command({ command: 'start' })
    },
    pause: () => command({ command: 'pause', action: 'pause' }),
    resume: () => command({ command: 'pause', action: 'resume' }),
    stop: () => command({ command: 'cancel' }),
    async camera() {
      const answer = await call('api/settings')
      expectOk(answer)
      const address = lineOf(inner(jsonOf(answer), 'webcam')['snapshotUrl'])
      return address ? seenFromHere(address, `${machine.address}/`, machine.address) : null
    }
  }
}

/**
 * OctoPrint’s way to give an app access without copying a key: the owner says yes in OctoPrint itself.
 * https://docs.octoprint.org/en/main/bundledplugins/appkeys.html
 */
export async function askOctoPrint(address: string, http: LinkTools['http'], signal: AbortSignal, wait = 1000): Promise<string> {
  const json = { 'Content-Type': 'application/json' }
  const probe = await http(new URL('plugin/appkeys/probe', `${address}/`))
  if (probe.status !== 204) throw new ForgeError('This OctoPrint can’t be asked for access. Copy an API key from its settings instead.')
  const asked = await http(new URL('plugin/appkeys/request', `${address}/`), { method: 'POST', headers: json, body: JSON.stringify({ app: 'JAY' }) })
  expectOk(asked)
  const token = jsonOf(asked)['app_token']
  if (typeof token !== 'string' || !/^[\w-]{8,128}$/.test(token)) throw new ForgeError('OctoPrint’s answer couldn’t be read.')
  for (let left = 180; left > 0 && !signal.aborted; left--) {
    const answer = await http(new URL(`plugin/appkeys/request/${token}`, `${address}/`))
    if (answer.status === 200) {
      const key = jsonOf(answer)['api_key']
      if (typeof key === 'string' && key) return key
    }
    if (answer.status !== 202) throw new ForgeError('OctoPrint didn’t give JAY access.')
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
  throw new ForgeError(signal.aborted ? 'Stopped.' : 'Nobody answered in OctoPrint. Ask again when you have it open.')
}
