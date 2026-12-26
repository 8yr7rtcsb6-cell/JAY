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

/**
 * The part of the memory that programs really hold. On a Mac the system fills whatever is free with files it can drop
 * at any time, and Node counts those as used, so every Mac would look full.
 */
export function memoryUse(platform: NodeJS.Platform, read: () => { total: number; free: number; fileBacked?: number; purgeable?: number }): number {
  if (platform !== 'darwin') return 1 - freemem() / totalmem()
  const { total, free, fileBacked = 0, purgeable = 0 } = read()
  return Math.min(1, Math.max(0, 1 - (free + fileBacked + purgeable) / total))
}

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
        memory: memoryUse(process.platform, () => process.getSystemMemoryInfo()),
        disk: await diskUse(folder),
        uptimeSeconds: Math.round(uptime())
      }
    }
  }
}
