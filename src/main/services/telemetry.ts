import { statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem, uptime } from 'node:os'
import type { Telemetry } from '@shared/types'

export interface TelemetryReader {
  read: () => Promise<Telemetry>
}

function cpuTimes(): { idle: number; total: number } {
  let idle = 0
  let total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return { idle, total }
}

const MIN_SAMPLE_MS = 500

async function diskUse(folder: string): Promise<number | null> {
  try {
    const { blocks, bavail } = await statfs(folder)
    return blocks > 0 ? 1 - bavail / blocks : null
  } catch {
    return null
  }
}

/** CPU load is measured between reads. Reads that come too close together reuse the last sample. */
export function createTelemetry(folder: string): TelemetryReader {
  let previous = cpuTimes()
  let sampledAt = Date.now()
  let cpu = 0
  return {
    read: async () => {
      if (Date.now() - sampledAt >= MIN_SAMPLE_MS) {
        const next = cpuTimes()
        const elapsed = next.total - previous.total
        if (elapsed > 0) cpu = 1 - (next.idle - previous.idle) / elapsed
        previous = next
        sampledAt = Date.now()
      }
      return {
        cpu,
        memory: 1 - freemem() / totalmem(),
        disk: await diskUse(folder),
        uptimeSeconds: Math.round(uptime())
      }
    }
  }
}
