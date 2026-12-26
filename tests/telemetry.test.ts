import { describe, expect, it } from 'vitest'
import { memoryUse } from '../src/main/services/telemetry'

describe('memory in use', () => {
  it('leaves out what a Mac can free at any time', () => {
    expect(memoryUse('darwin', () => ({ total: 16_000, free: 160, fileBacked: 5_840, purgeable: 400 }))).toBeCloseTo(0.6)
    expect(memoryUse('darwin', () => ({ total: 100, free: 60, fileBacked: 60 }))).toBe(0)
  })
  it('asks Node elsewhere', () => {
    const use = memoryUse('linux', () => ({ total: 0, free: 0 }))
    expect(use).toBeGreaterThan(0)
    expect(use).toBeLessThan(1)
  })
})
