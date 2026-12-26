import { arch, cpus, hostname, release, totalmem, type } from 'node:os'
import type { TelemetryReader } from '../../services/telemetry'
import type { Skill } from './types'

export function createSystemSkill(telemetry: TelemetryReader): Skill {
  return {
    name: 'system',
    description: 'Hardware, load and operating system',
    run: async () => {
      const { cpu, memory } = await telemetry.read()
      const processors = cpus()
      const gigabytes = (totalmem() / 1024 ** 3).toFixed(1)
      return [
        '| | |',
        '|---|---|',
        `| Host | ${hostname()} |`,
        `| System | ${type()} ${release()} (${arch()}) |`,
        `| Processor | ${processors[0]?.model.trim() ?? 'Unknown'}, ${processors.length} threads |`,
        `| CPU load | ${Math.round(cpu * 100)}% |`,
        `| Memory | ${Math.round(memory * 100)}% of ${gigabytes} GB |`
      ].join('\n')
    }
  }
}
