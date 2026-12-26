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

/** Milliseconds between two pictures while nothing happens. The slow drift looks the same, for a fraction of the work. */
const REST_MS = { focused: 1000 / 30, elsewhere: 1000 / 15 }
/** Timers and screens are never exact, so a picture may come this much early. */
const EARLY_MS = 4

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
    /** What the last still picture showed. */
    let shown = ''

    const draw = (now: number): void => {
      request = requestAnimationFrame(draw)
      const still = isCalm()
      const atRest = (modeRef.current === 'idle' || modeRef.current === 'offline') && frame.pulse < 0.01 && Math.abs(LOOKS[modeRef.current].glow - frame.glow) < 0.01
      if (atRest && now - previous < REST_MS[document.hasFocus() ? 'focused' : 'elsewhere'] - EARLY_MS) return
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

      const scale = devicePixelRatio
      const size = canvas.clientWidth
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
      unsubscribe()
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden className="block aspect-square w-full" />
}
