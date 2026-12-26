import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPersist, persist, startPersist } from '../src/renderer/src/lib/persist'

interface Save {
  epoch: number
  put: unknown[]
  remove: string[]
}
let saves: Save[] = []
let working = true
const item = (id: string, name = id): { id: string; name: string } => ({ id, name })

beforeEach(() => {
  vi.useFakeTimers()
  saves = []
  working = true
  vi.stubGlobal('window', {
    setTimeout, clearTimeout,
    jay: { library: { save: async (save: Save) => { if (!working) throw new Error('disk full'); saves.push(save) } } }
  })
  startPersist(7, { conversations: [], memories: [], projects: [], councils: [], designs: [] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('persist', () => {
  it('sends only what changed, and what went', async () => {
    const [a, b] = [item('a'), item('b')]
    persist('projects', [a, b] as never)
    await flushPersist()
    persist('projects', [a, item('b', 'new')] as never)
    await flushPersist()
    persist('projects', [a] as never)
    await flushPersist()
    expect(saves.map(({ epoch, put, remove }) => [epoch, (put as { name: string }[]).map(({ name }) => name), remove])).toEqual([[7, ['a', 'b'], []], [7, ['new'], []], [7, [], ['b']]])
  })
  it('doesn’t wait for a pause that never comes', async () => {
    // A streaming reply changes the list every few milliseconds.
    for (let step = 0; step < 100; step++) {
      persist('conversations', [item('c', `${step}`)] as never)
      await vi.advanceTimersByTimeAsync(40)
    }
    expect(saves.length).toBeGreaterThanOrEqual(2)
    expect(saves.length).toBeLessThan(10)
  })
  it('tries again after a failure, with everything that is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    working = false
    persist('memories', [item('a')] as never)
    await vi.advanceTimersByTimeAsync(2000)
    persist('memories', [item('a'), item('b')] as never)
    await vi.advanceTimersByTimeAsync(2000)
    expect(saves).toEqual([])
    working = true
    await vi.advanceTimersByTimeAsync(10_000)
    expect(saves.flatMap(({ put }) => (put as { id: string }[]).map(({ id }) => id))).toEqual(['a', 'b'])
  })
})
