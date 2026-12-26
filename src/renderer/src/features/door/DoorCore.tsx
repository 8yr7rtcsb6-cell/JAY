import { useEffect, useRef } from 'react'
import { readCoreColours } from '@/lib/coreColours'
import { renderCore, TRACE_LENGTH, type CoreFrame } from '../core/renderCore'

const REST = { speed: 0.55, energy: 0.25, glow: 0.8, listening: 0, thinking: 0, speaking: 0 }
const BUSY = { ...REST, speed: 2.2, energy: 0.3, glow: 0.95, thinking: 1 }
const KEYS = ['speed', 'energy', 'glow', 'thinking'] as const
const FRAME_MS = 1000 / 30 - 4

const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset['calm'] === 'true'

/** JAY's core before anyone is in. It knows no chat, voice or computer yet, so its outer arcs stay empty. */
export function DoorCore({ busy }: { busy: boolean }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const busyRef = useRef(busy)
  useEffect(() => {
    busyRef.current = busy
  }, [busy])
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const frame: CoreFrame = { ...REST, glow: 0, phase: 0, pulse: 0, cpu: 0, memory: 0, trace: new Array<number>(TRACE_LENGTH).fill(0), traceStep: 0, shape: new Float32Array(1024) }
    let previous = performance.now()
    let request = 0
    let shown = ''
    const draw = (now: number): void => {
      request = requestAnimationFrame(draw)
      if (now - previous < FRAME_MS) return
      const seconds = Math.min((now - previous) / 1000, 0.1)
      previous = now
      const still = isCalm()
      const look = busyRef.current ? BUSY : REST
      const ease = still ? 1 : 1 - Math.exp(-seconds * 3.5)
      for (const key of KEYS) frame[key] += (look[key] - frame[key]) * ease
      if (!still) frame.phase += seconds * frame.speed
      const pixels = Math.round(canvas.clientWidth * devicePixelRatio)
      const colours = readCoreColours()
      const next = still ? [busyRef.current, pixels, colours.main].join() : ''
      if (still && next === shown) return
      shown = next
      if (canvas.width !== pixels || canvas.height !== pixels) canvas.width = canvas.height = pixels
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      renderCore(ctx, canvas.clientWidth, frame, colours)
    }
    request = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(request)
  }, [])
  return <canvas ref={canvasRef} aria-hidden className="block aspect-square w-full" />
}
