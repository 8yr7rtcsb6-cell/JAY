import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseMachine, type ForgeData, type ForgeEntry, type ForgeJob, type Machine } from '@shared/forge'
import type { Safe } from '../security/safe'
import { SealError } from '../security/seal'
import { isRecord } from '../services/guards'
import { ForgeError } from './gcode'

export const MOST_JOBS = 30
const MOST_ENTRIES = 200

export const sha256 = (file: Uint8Array): string => createHash('sha256').update(file).digest('hex')

export interface ForgeStore {
  data: ForgeData
  saveMachines: () => Promise<void>
  addJob: (job: ForgeJob, file: Uint8Array) => Promise<void>
  removeJob: (id: string) => Promise<void>
  /** The exact bytes that were checked. Fails when they changed since. */
  readJob: (job: ForgeJob) => Promise<Uint8Array<ArrayBuffer>>
  log: (entry: ForgeEntry) => Promise<void>
}

const ID = /^[0-9a-f-]{36}$/

function restoreMachine(value: unknown): Machine[] {
  if (!isRecord(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) return []
  const { id, size, camera, name, kind, link, address, user, fullPower, preset } = value
  const [width, depth, height] = Array.isArray(size) ? (size as unknown[]) : []
  try {
    const draft = parseMachine({
      name, kind, link, width, depth, height,
      ...(address ? { address } : {}), ...(user ? { user } : {}), ...(fullPower ? { fullPower } : {}), ...(preset ? { preset } : {})
    })
    const seen = isRecord(camera) && typeof camera['address'] === 'string' ? { address: camera['address'], allowed: camera['allowed'] === true } : { address: '', allowed: false }
    return [{ id, ...machineOf(draft), camera: seen, secret: false }]
  } catch {
    return []
  }
}

export const machineOf = ({ width, depth, height, ...draft }: ReturnType<typeof parseMachine>): Omit<Machine, 'id' | 'camera' | 'secret'> => ({
  address: '', user: '', preset: '', fullPower: draft.link === 'duet' ? 255 : 1000, ...draft, size: [width, depth, height]
})

const looksLikeJob = (value: unknown): value is ForgeJob =>
  isRecord(value) && typeof value['id'] === 'string' && ID.test(value['id']) && typeof value['sha256'] === 'string' && /^[0-9a-f]{64}$/.test(value['sha256']) &&
  typeof value['name'] === 'string' && typeof value['machine'] === 'string' && isRecord(value['facts']) && Array.isArray(value['findings']) && typeof value['simulationOnly'] === 'boolean'

/** Machines, prepared files and the logbook, in a folder of their own. */
export async function createForgeStore(folder: string, safe: Safe): Promise<ForgeStore> {
  const files = join(folder, 'files')
  const lists = { machines: safe.json(join(folder, 'machines.json')), jobs: safe.json(join(folder, 'jobs.json')), log: safe.json(join(folder, 'log.json')) }
  const [machines, jobs, log] = await Promise.all([lists.machines.read(), lists.jobs.read(), lists.log.read()])
  const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  const data: ForgeData = {
    machines: listOf(machines).flatMap(restoreMachine),
    jobs: listOf(jobs).filter(looksLikeJob),
    log: listOf(log).filter((entry): entry is ForgeEntry => isRecord(entry) && typeof entry['at'] === 'string' && typeof entry['event'] === 'string')
  }
  const pathOf = (id: string): string => join(files, `${id}.gcode`)
  const removeJob = async (id: string): Promise<void> => {
    data.jobs = data.jobs.filter((job) => job.id !== id)
    await lists.jobs.write(data.jobs)
    await rm(pathOf(id), { force: true })
  }

  return {
    data,
    saveMachines: () => lists.machines.write(data.machines.map(({ secret: _, ...machine }) => machine)),
    async addJob(job, file) {
      await mkdir(files, { recursive: true })
      await safe.write(pathOf(job.id), file)
      data.jobs = [job, ...data.jobs]
      for (const old of data.jobs.slice(MOST_JOBS)) await removeJob(old.id)
      await lists.jobs.write(data.jobs)
    },
    removeJob,
    async readJob(job) {
      const file = await safe.read(pathOf(job.id)).catch((error: unknown) => {
        if (error instanceof SealError) throw new ForgeError('The file has changed since JAY checked it, so it can’t be used. Make it again.')
        return null
      })
      if (!file) throw new ForgeError('The file is gone. Make it again.')
      if (sha256(file) !== job.sha256) throw new ForgeError('The file has changed since JAY checked it, so it can’t be used. Make it again.')
      return new Uint8Array(file)
    },
    async log(entry) {
      data.log = [entry, ...data.log].slice(0, MOST_ENTRIES)
      await lists.log.write(data.log)
    }
  }
}
