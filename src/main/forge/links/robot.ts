import { connect } from 'node:net'
import { isRobotProgram, type MachineState } from '@shared/forge'
import { ForgeError } from '../gcode'
import { ownLookup, parseAddress, reasonOf } from '../http'
import { lineOf, report, type Link, type LinkTools } from './types'

const PORT = 29_999

/** These are all the words JAY has for a robot. Releasing brakes or protective stops isn’t among them. */
type Word = 'robotmode' | 'safetystatus' | 'programState' | 'is in remote control' | 'play' | 'pause' | 'stop' | `load ${string}`
export type Ask = (words: Word[]) => Promise<string[]>

/** One short conversation with the Dashboard Server: a greeting, then an answer for every line. */
export const createAsk = (address: string, port = PORT): Ask => (words) =>
  new Promise((resolve, reject) => {
    const answers: string[] = []
    let rest = ''
    let greeted = false
    const host = parseAddress(address).hostname.replace(/^\[|\]$/g, '')
    const socket = connect({ host, port, lookup: ownLookup })
    const timer = setTimeout(() => fail(new ForgeError('The robot doesn’t answer.')), 6000)
    const fail = (error: unknown): void => {
      clearTimeout(timer)
      socket.destroy()
      reject(reasonOf(error))
    }
    socket.on('error', fail)
    socket.on('close', () => fail(new ForgeError('The robot ended the connection. It takes only a few at a time.')))
    socket.on('data', (data) => {
      rest += data.toString('utf8')
      if (rest.length > 10_000) return fail(new ForgeError('Something else is answering at this address.'))
      for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
        const line = rest.slice(0, end).trim()
        rest = rest.slice(end + 1)
        if (!greeted) {
          if (!/Universal Robots Dashboard Server/i.test(line)) return fail(new ForgeError('Something else is answering at this address.'))
          greeted = true
        } else answers.push(line)
        const next = words[answers.length]
        if (next === undefined) {
          clearTimeout(timer)
          socket.removeAllListeners('close')
          socket.end()
          return resolve(answers)
        }
        socket.write(`${next}\n`)
      }
    })
  })

const after = (answer: string | undefined): string => (answer ?? '').replace(/^[^:]*:\s*/, '').trim()

/**
 * Universal Robots’ Dashboard Server. JAY starts programs that were made and tested on the robot. It
 * never writes one, so nothing it or an AI made up can move a real arm.
 */
export function createRobot({ machine }: Pick<LinkTools, 'machine'>, ask: Ask = createAsk(machine.address)): Link {
  const refuse = (answer: string | undefined): never => {
    throw new ForgeError(`The robot said: ${lineOf(answer) || 'nothing'}`)
  }
  return {
    async status() {
      const [mode, safety, state, remote] = (await ask(['robotmode', 'safetystatus', 'programState', 'is in remote control'])) as [string, string, string, string]
      const [safe, robot] = [after(safety).toUpperCase(), after(mode).toUpperCase()]
      if (safe !== 'NORMAL' && safe !== 'REDUCED') {
        return report('fault', `Safety stop (${safe.toLowerCase().replaceAll('_', ' ') || 'unknown'}). Find out why, then clear it at the robot.`)
      }
      if (robot !== 'RUNNING') return report('attention', `The arm isn’t ready (${robot.toLowerCase().replaceAll('_', ' ') || 'unknown'}). Start it at the robot.`)
      const [, doing = '', program = ''] = /^(\w+)\s*(.*)$/.exec(state.trim()) ?? []
      const work = { name: lineOf(program), progress: null, elapsed: null, left: null }
      const now: MachineState | undefined = ({ PLAYING: 'running', PAUSED: 'paused', STOPPED: 'idle' } as const)[doing.toUpperCase()]
      if (now === 'running' || now === 'paused') return report(now, '', { work })
      if (!/^true$/i.test(remote.trim())) return report('attention', 'Switch the robot to remote control on its own screen.')
      return report(now ?? 'busy')
    },
    async start({ name }) {
      if (!isRobotProgram(name)) throw new ForgeError('This isn’t the name of a robot program.')
      const [loaded] = await ask([`load ${name}`])
      if (!/^Loading program/i.test(loaded ?? '')) refuse(loaded)
      // Loading takes a moment. Universal Robots’ own client waits for this answer as well.
      const wanted = `STOPPED ${name.split('/').at(-1) ?? name}`
      for (let left = 20; ; left--) {
        const [state = ''] = await ask(['programState'])
        if (state.trim() === wanted) break
        if (left === 0) throw new ForgeError('The robot has a different program ready than the one you approved, so JAY didn’t start it.')
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      const [played] = await ask(['play'])
      if (!/^Starting program/i.test(played ?? '')) refuse(played)
    },
    async pause() {
      const [answer] = await ask(['pause'])
      if (!/^Pausing program/i.test(answer ?? '')) refuse(answer)
    },
    async resume() {
      const [answer] = await ask(['play'])
      if (!/^Starting program/i.test(answer ?? '')) refuse(answer)
    },
    async stop() {
      const [answer] = await ask(['stop'])
      if (!/^Stopped/i.test(answer ?? '')) refuse(answer)
    },
    camera: () => Promise.resolve(null)
  }
}
