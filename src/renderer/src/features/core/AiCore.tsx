import { useEffect, useRef } from 'react'
import { isCalm, readCoreColours } from '@/lib/look'
import { useChat } from '@/stores/chat'
import { speakerLevel, speakerShape } from '@/stores/speaker'
import { microphoneLevel } from '@/stores/voice'
import { useSystem } from '@/stores/system'
import type { CoreMode } from './mode'
import { renderCore, TRACE_LENGTH, TRACE_RATE, type CoreFrame, type CoreLook } from './renderCore'

const STILL = { listening: 0, thinking: 0, speaking: 0 }
const LOOKS: Record<CoreMode, CoreLook> = {
  idle: { speed: 0.55, energy: 0.25, glow: 0.8, ...STILL },
  listening: { speed: 0.4, energy: 0.2, glow: 0.95, ...STILL, listening: 1 },
  thinking: { speed: 2.2, energy: 0.3, glow: 0.95, ...STILL, thinking: 1 },
  replying: { speed: 1.4, energy: 0.8, glow: 1, ...STILL },
  speaking: { speed: 0.8, energy: 0.35, glow: 1, ...STILL, speaking: 1 },
  offline: { speed: 0.2, energy: 0.08, glow: 0.38, ...STILL }
}
const LOOK_KEYS = ['speed', 'energy', 'glow', 'listening', 'thinking', 'speaking'] as const

/** Without a key or the mouse for this long, probably nobody is looking. */
const AWAY_MS = 60_000
/** Milliseconds between two pictures while nothing happens. The slow drift looks the same, for a fraction of the work. */
const REST_MS = { focused: 1000 / 24, elsewhere: 1000 / 10 }
/** About half a frame of a usual screen, which the wait for the next one adds. */
const FRAME_MS = 8
/** A still picture only has to notice that something changed. */
const STILL_MS = 200
/** More pixels than this can't be seen in something this soft. */
const MOST_PIXELS = 2

/** Stands in for a live voice when the user prefers less motion. */
const CALM_TRACE = Array.from({ length: TRACE_LENGTH }, (_, index) => (index % 6 === 0 ? 0.45 : 0.12))

export function AiCore({ mode }: { mode: CoreMode }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const modeRef = useRef(mode)

  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  // One animation loop for the component's lifetime. It reads the mode and the
  // stores directly, so tokens and telemetry never re-render React.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const trace = new Array<number>(TRACE_LENGTH).fill(0)
    const shape = new Float32Array(1024)
    const frame: CoreFrame = {
      // It wakes up: dark at first, then the light and the arcs come in.
      ...LOOKS.offline,
      glow: 0,
      phase: 0,
      pulse: 0,
      cpu: 0,
      memory: 0,
      trace,
      traceStep: 0,
      shape
    }
    let previous = performance.now()
    let request = 0
    let timer = 0
    let touched = previous
    const onTouch = (): void => void (touched = performance.now())
    window.addEventListener('pointermove', onTouch, { passive: true })
    window.addEventListener('keydown', onTouch)
    let size = canvas.clientWidth
    const observer = new ResizeObserver(() => (size = canvas.clientWidth))
    observer.observe(canvas)
    /** What the last still picture showed. */
    let shown = ''

    const draw = (now: number): void => {
      const still = isCalm()
      const atRest = (modeRef.current === 'idle' || modeRef.current === 'offline') && frame.pulse < 0.01 && Math.abs(LOOKS[modeRef.current].glow - frame.glow) < 0.01
      // At rest a timer waits, because asking for every frame wakes the whole computer up to 120 times a second.
      const pause = still ? STILL_MS : atRest ? REST_MS[document.hasFocus() && now - touched < AWAY_MS ? 'focused' : 'elsewhere'] : 0
      if (pause) timer = window.setTimeout(() => (request = requestAnimationFrame(draw)), pause - FRAME_MS)
      else request = requestAnimationFrame(draw)
      const seconds = Math.min((now - previous) / 1000, 0.1)
      previous = now
      const ease = still ? 1 : 1 - Math.exp(-seconds * 3.5)

      const look = LOOKS[modeRef.current]
      const telemetry = useSystem.getState().telemetry
      for (const key of LOOK_KEYS) frame[key] += (look[key] - frame[key]) * ease
      frame.cpu += ((telemetry?.cpu ?? 0) - frame.cpu) * ease
      frame.memory += ((telemetry?.memory ?? 0) - frame.memory) * ease

      // Only a voice that belongs to the conversation moves the core. While JAY waits for
      // its name, the core stays calm, whatever is said in the room.
      const level =
        modeRef.current === 'listening' ? microphoneLevel() : modeRef.current === 'speaking' ? speakerLevel() : 0
      frame.pulse = still ? 0 : Math.max(frame.pulse * Math.exp(-seconds * 5), level)
      frame.trace = still ? CALM_TRACE : trace
      if (still) shape.fill(0)
      else {
        frame.phase += seconds * frame.speed
        speakerShape(shape)
        frame.traceStep += seconds * TRACE_RATE
        while (frame.traceStep >= 1) {
          frame.traceStep--
          trace.unshift(level)
          trace.pop()
        }
      }

      const scale = Math.min(MOST_PIXELS, devicePixelRatio)
      const pixels = Math.round(size * scale)
      const colours = readCoreColours()
      if (still) {
        const next = [modeRef.current, pixels, colours.main, frame.cpu.toFixed(2), frame.memory.toFixed(2)].join()
        if (next === shown) return
        shown = next
      } else shown = ''
      // Both sides, because a new canvas is 300 by 150 and one side can match by chance.
      if (canvas.width !== pixels || canvas.height !== pixels) canvas.width = canvas.height = pixels
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      renderCore(ctx, size, frame, colours)
    }
    request = requestAnimationFrame(draw)

    const unsubscribe = useChat.subscribe((state, before) => {
      if (state.activeId && state.messages !== before.messages) {
        frame.pulse = Math.min(1, frame.pulse + 0.35)
      }
    })

    return () => {
      cancelAnimationFrame(request)
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('pointermove', onTouch)
      window.removeEventListener('keydown', onTouch)
      unsubscribe()
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden className="block aspect-square w-full" />
}
