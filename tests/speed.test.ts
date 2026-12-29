import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { startTracker } from '../src/renderer/src/lib/hands/tracker'

const SOURCE = resolve(import.meta.dirname, '../src')
const RENDERER = join(SOURCE, 'renderer/src')

/** Every file a file needs before it can run, without those it only asks for later. */
function needs(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const visit = (file: string): void => {
    if (files.has(file)) return
    files.add(file)
    for (const [, what = '', from = ''] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?:([^'"]*?)\sfrom\s+)?'([^']+)'/gm)) {
      if (what.startsWith('type ') || /\.css$|\?/.test(from)) continue
      const base = from.startsWith('@/') ? join(RENDERER, from.slice(2)) : from.startsWith('@shared/') ? join(SOURCE, 'shared', from.slice(8)) : from.startsWith('.') ? resolve(dirname(file), from) : null
      if (!base) packages.add(from)
      else {
        const found = ['.ts', '.tsx', '/index.ts', ''].map((end) => base + end).find((path) => { try { return readFileSync(path).length >= 0 } catch { return false } })
        if (!found) throw new Error(`${file} needs ${from}, which isn’t there`)
        visit(found)
      }
    }
  }
  visit(entry)
  return { files, packages }
}

describe('what is loaded before anybody asks for it', () => {
  it('is no 3D and none of JAY’s sections on the sign-in page', () => {
    const { files, packages } = needs(join(RENDERER, 'main.tsx'))
    expect([...packages].filter((name) => /three|react-markdown|remark|mediapipe|rapier/.test(name))).toEqual([])
    expect([...files].filter((file) => /stores\/(?:chat|studio|cad|assets)|app\/App/.test(file))).toEqual([])
    expect(files.size).toBeGreaterThan(10)
  })
  it('is no section before it is opened, except the stage JAY starts with', () => {
    const { files } = needs(join(RENDERER, 'app/App.tsx'))
    expect([...files].filter((file) => /(?:Admin|Assets|Cad|Connections|Council|Forge|Memory|Physics|Projects|Security|Settings|Computer|Skills|Ultron)View\.tsx$/.test(file))).toEqual([])
  })
  it('is no provider’s library when JAY starts', () => {
    expect([...needs(join(SOURCE, 'main/index.ts')).packages].filter((name) => /anthropic|sherpa|pdfjs|phonemizer/.test(name))).toEqual([])
  })
})

describe('the pictures hand tracking looks at', () => {
  it('is always the newest one, right after the last, and never two at once', async () => {
    let onFrame: (() => void) | null = null
    const video = { videoWidth: 1280, videoHeight: 720, requestVideoFrameCallback: (then: () => void) => ((onFrame = then), 1), cancelVideoFrameCallback: () => (onFrame = null) }
    const sent: string[] = []
    const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, terminate: vi.fn(), postMessage: ({ type }: { type: string }) => void sent.push(type) }
    vi.stubGlobal('Worker', class { constructor() { return worker } })
    vi.stubGlobal('document', { baseURI: 'http://jay.test/' })
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ close: () => undefined }))
    const settle = (): Promise<void> => new Promise((done) => void setTimeout(done, 0))
    const camera = async (): Promise<void> => { onFrame?.(); await settle() }
    const answer = async (data: unknown): Promise<void> => { worker.onmessage?.({ data }); await settle() }
    const tracker = startTracker(video as unknown as HTMLVideoElement, { detection: 0.5, tracking: 0.5, card: false }, { onReady: () => undefined, onHands: () => undefined, onError: (error) => { throw error } })

    await camera()
    expect(sent).toEqual(['start']) // Not ready yet.
    await answer({ type: 'ready' })
    expect(sent).toEqual(['start', 'frame'])
    await camera()
    await camera()
    expect(sent.length).toBe(2) // Still busy with the first.
    await answer({ type: 'hands', hands: [], at: 1 })
    expect(sent.length).toBe(3) // The camera has a newer one, so there is nothing to wait for.
    await answer({ type: 'hands', hands: [], at: 2 })
    expect(sent.length).toBe(3) // It has seen that one.
    await camera()
    expect(sent.length).toBe(4)
    tracker.stop()
    expect(worker.terminate).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
  })
})
