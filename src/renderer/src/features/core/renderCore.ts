/**
 * Draws one frame of the AI core. No React and no DOM beyond the canvas context,
 * so the look can change without touching the component that drives it.
 */

import type { CoreColours } from '@/lib/coreColours'

const TAU = Math.PI * 2

export interface CoreLook {
  /** Rotation speed multiplier. */
  speed: number
  /** How far the membranes and filaments move, 0 to 1. */
  energy: number
  /** Brightness, 0 to 1. */
  glow: number
  /** How much of each activity's own drawing shows, 0 to 1. */
  listening: number
  thinking: number
  speaking: number
}

/** How many past moments the ripples show, and how many of those pass in a second. */
export const TRACE_LENGTH = 24
export const TRACE_RATE = 20

export interface CoreFrame extends CoreLook {
  /** Accumulated animation time in seconds, already scaled by speed. */
  phase: number
  /** Decaying kick added by each reply token, 0 to 1. */
  pulse: number
  /** Load shown on the outer arcs, 0 to 1. */
  cpu: number
  memory: number
  /** Loudness of whoever is talking over the last second, newest first. */
  trace: number[]
  /** How far the next moment of `trace` is, 0 to 1, so the ripples glide. */
  traceStep: number
  /** The sound JAY is making right now. */
  shape: Float32Array
}

let colours: CoreColours = { main: '56 225 255', deep: '58 122 255', bright: '214 248 255', adds: true }
const main = (alpha: number): string => `rgb(${colours.main} / ${alpha})`
const deep = (alpha: number): string => `rgb(${colours.deep} / ${alpha})`
const bright = (alpha: number): string => `rgb(${colours.bright} / ${alpha})`

type Context = CanvasRenderingContext2D

/** Steps of brightness among the filaments. More can't be told apart. */
const SHADES = 12

export function renderCore(ctx: Context, size: number, frame: CoreFrame, theme: CoreColours): void {
  colours = theme
  const radius = size / 2
  ctx.save()
  ctx.clearRect(0, 0, size, size)
  ctx.translate(radius, radius)
  ctx.globalCompositeOperation = colours.adds ? 'lighter' : 'source-over'
  drawHalo(ctx, radius, frame)
  drawFilaments(ctx, radius, frame)
  drawMembranes(ctx, radius, frame)
  drawMotes(ctx, radius, frame)
  if (frame.listening > 0.01) drawInflow(ctx, radius, frame)
  if (frame.thinking > 0.01) drawOrbits(ctx, radius, frame)
  if (frame.speaking > 0.01) drawVoice(ctx, radius, frame)
  drawGauges(ctx, radius, frame)
  ctx.restore()
}

function drawHalo(ctx: Context, radius: number, { glow, pulse }: CoreFrame): void {
  const reach = radius * 0.98
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, reach)
  halo.addColorStop(0, main(0.5 * glow + 0.3 * pulse))
  halo.addColorStop(0.12, main(0.3 * glow + 0.12 * pulse))
  halo.addColorStop(0.42, deep(0.13 * glow))
  halo.addColorStop(1, deep(0))
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(0, 0, reach, 0, TAU)
  ctx.fill()
}

/** Overlapping closed curves that breathe out of step with each other. */
function drawMembranes(ctx: Context, radius: number, frame: CoreFrame): void {
  const { phase, energy, pulse, listening, thinking, speaking } = frame
  // They make room for the drawing that belongs to the activity.
  const glow = frame.glow * (1 - 0.55 * Math.max(listening * 0.6, thinking, speaking * 0.7))
  const layers = 7
  for (let layer = 0; layer < layers; layer++) {
    const depth = layer / (layers - 1)
    // Thinking draws them together, listening opens them like an iris.
    const base = radius * (0.2 + depth * (0.24 - thinking * 0.16) + listening * 0.05 + pulse * 0.025)
    const swing = radius * (0.012 + energy * 0.05) * (0.5 + depth)
    const drift = phase * (layer % 2 ? 0.5 : -0.38) + layer * 1.7

    ctx.beginPath()
    for (let step = 0; step <= 140; step++) {
      const angle = (step / 140) * TAU
      const wobble =
        Math.sin(angle * 3 + drift) * 0.55 +
        Math.sin(angle * 5 - drift * 1.4 + layer) * 0.3 +
        Math.sin(angle * 2 + phase * 0.6 + layer * 2) * 0.4
      const r = base + wobble * swing
      const x = Math.cos(angle) * r
      const y = Math.sin(angle) * r
      if (step === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fillStyle = deep(0.035 * glow)
    ctx.fill()
    ctx.lineWidth = layer === layers - 1 ? 1.8 : 1.1
    ctx.strokeStyle = (layer % 3 === 1 ? deep : main)((0.75 - depth * 0.25) * glow)
    ctx.stroke()
  }
}

/** Radial strokes whose length ripples around the ring. */
function drawFilaments(ctx: Context, radius: number, frame: CoreFrame): void {
  const { phase, energy, pulse, listening, speaking } = frame
  const glow = frame.glow * (1 - 0.7 * Math.max(listening, speaking))
  const count = 180
  const inner = radius * 0.6
  ctx.lineWidth = Math.max(1, radius * 0.006)
  ctx.lineCap = 'round'
  // Strokes of nearly the same brightness are drawn together, because every separate one costs as much as all of them.
  const paths = Array.from({ length: SHADES }, () => new Path2D())
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * TAU
    const ripple =
      0.5 +
      0.28 * Math.sin(angle * 4 + phase * 1.1) +
      0.22 * Math.sin(angle * 9 - phase * 1.9) * Math.sin(angle * 2 + phase * 0.5)
    const length = radius * (0.02 + ripple * (0.045 + energy * 0.09 + pulse * 0.05))
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const path = paths[Math.max(0, Math.min(SHADES - 1, Math.floor(ripple * SHADES)))]
    path?.moveTo(cos * inner, sin * inner)
    path?.lineTo(cos * (inner + length), sin * (inner + length))
  }
  paths.forEach((path, shade) => {
    ctx.strokeStyle = main((0.14 + ((shade + 0.5) / SHADES) * 0.6) * glow)
    ctx.stroke(path)
  })
}

/** Points on tilted orbits, dimmer on the far side. */
function drawMotes(ctx: Context, radius: number, { phase, glow }: CoreFrame): void {
  for (let index = 0; index < 48; index++) {
    const seed = (index * 0.618034) % 1
    const tilt = 0.25 + seed * 0.6
    const spin = index * 2.399
    const angle = phase * (0.25 + seed * 0.55) + index * 1.3
    const orbit = radius * (0.46 + seed * 0.1)
    const flatX = Math.cos(angle) * orbit
    const flatY = Math.sin(angle) * orbit * tilt
    const near = (Math.sin(angle) + 1) / 2
    ctx.fillStyle = bright((0.12 + near * 0.75) * glow)
    ctx.beginPath()
    ctx.arc(
      flatX * Math.cos(spin) - flatY * Math.sin(spin),
      flatX * Math.sin(spin) + flatY * Math.cos(spin),
      radius * (0.003 + near * 0.0055),
      0,
      TAU
    )
    ctx.fill()
  }
}

/**
 * Listening: sound arrives from outside. Strokes on the rim point inwards, as
 * long as the voice is loud, and ripples close in on the centre.
 */
function drawInflow(ctx: Context, radius: number, frame: CoreFrame): void {
  const { listening, trace, traceStep, glow } = frame
  const count = 96
  const rim = radius * 0.8
  ctx.lineCap = 'round'
  ctx.lineWidth = Math.max(1.2, radius * 0.011)
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * TAU - Math.PI / 2
    // New sound enters at the top and runs down both sides.
    const age = Math.min(index, count - index) / (count / 2)
    const level = trace[Math.round(age * (TRACE_LENGTH - 1))] ?? 0
    const length = radius * (0.018 + level * 0.17) * listening
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    ctx.strokeStyle = main((0.35 + level * 0.65) * glow * listening)
    ctx.beginPath()
    ctx.moveTo(cos * rim, sin * rim)
    ctx.lineTo(cos * (rim - length), sin * (rim - length))
    ctx.stroke()
  }
  drawRipples(ctx, frame, radius * 0.62, radius * 0.4, listening, traceStep)
}

/** Speaking: sound leaves. The ring is JAY's real voice, and its echoes spread outwards. */
function drawVoice(ctx: Context, radius: number, frame: CoreFrame): void {
  const { speaking, shape, trace, traceStep, glow } = frame
  const steps = 180
  const level = trace[0] ?? 0
  for (const [size, alpha] of [
    [1, 0.95],
    [0.55, 0.4],
    [-0.8, 0.3]
  ] as const) {
    ctx.beginPath()
    for (let step = 0; step <= steps; step++) {
      // There and back again, so the ends of the wave meet.
      const place = 1 - Math.abs((step / steps) * 2 - 1)
      const sample = shape[Math.floor(place * (shape.length / 2 - 1))] ?? 0
      const angle = (step / steps) * TAU - Math.PI / 2
      const r = radius * (0.47 + level * 0.03 + Math.max(-0.13, Math.min(0.13, sample * 0.42)) * size)
      ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r)
    }
    ctx.closePath()
    ctx.lineWidth = Math.max(1, radius * (size === 1 ? 0.014 : 0.007))
    ctx.strokeStyle = (size === 1 ? bright : main)(alpha * glow * speaking)
    ctx.stroke()
  }
  drawRipples(ctx, frame, radius * 0.56, radius * 0.84, speaking, traceStep)
}

/** One ring for every past moment, travelling from one radius to another as it ages. */
function drawRipples(
  ctx: Context,
  { trace, glow }: CoreFrame,
  from: number,
  to: number,
  strength: number,
  step: number
): void {
  for (let index = 0; index < TRACE_LENGTH; index += 2) {
    const age = (index + step) / TRACE_LENGTH
    const level = trace[index] ?? 0
    const alpha = level * Math.sin(Math.min(1, age * 1.4) * Math.PI) * 0.75 * glow * strength
    if (alpha < 0.01) continue
    ctx.lineWidth = 1 + level * 2.5
    ctx.strokeStyle = main(alpha)
    ctx.beginPath()
    ctx.arc(0, 0, from + (to - from) * age, 0, TAU)
    ctx.stroke()
  }
}

/** Thinking: nothing comes in or goes out. Three lights chase each other around a small, tight core. */
function drawOrbits(ctx: Context, radius: number, { phase, thinking, glow }: CoreFrame): void {
  const trail = 46
  const orbit = radius * 0.5
  ctx.lineCap = 'round'
  for (let index = 0; index < 3; index++) {
    const tilt = (index / 3) * Math.PI + phase * 0.12
    const squash = 0.34
    const head = phase * (1.15 + index * 0.17) + index * 2.1
    const at = (angle: number): [number, number] => {
      const x = Math.cos(angle) * orbit
      const y = Math.sin(angle) * orbit * squash
      return [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)]
    }
    ctx.lineWidth = 1
    ctx.strokeStyle = deep(0.4 * thinking * glow)
    ctx.beginPath()
    ctx.ellipse(0, 0, orbit, orbit * squash, tilt, 0, TAU)
    ctx.stroke()
    for (let step = 0; step < trail; step++) {
      const fade = 1 - step / trail
      ctx.lineWidth = radius * (0.004 + 0.02 * fade)
      ctx.strokeStyle = main(fade * fade * 0.9 * thinking * glow)
      ctx.beginPath()
      ctx.moveTo(...at(head - step * 0.045))
      ctx.lineTo(...at(head - (step + 1) * 0.045))
      ctx.stroke()
    }
    ctx.fillStyle = bright(0.95 * thinking)
    ctx.beginPath()
    ctx.arc(...at(head), radius * 0.018, 0, TAU)
    ctx.fill()
  }
}

/** Left arc fills with CPU load, right arc with memory, both from the bottom up. */
function drawGauges(ctx: Context, radius: number, { cpu, memory, glow }: CoreFrame): void {
  const r = radius * 0.88
  const gap = 0.16
  const span = Math.PI - gap * 2
  const bottom = Math.PI / 2
  ctx.lineCap = 'round'

  const gauge = (value: number, direction: 1 | -1): void => {
    const start = bottom + gap * direction
    const arc = (amount: number): void => {
      ctx.beginPath()
      ctx.arc(0, 0, r, start, start + span * amount * direction, direction === -1)
      ctx.stroke()
    }
    ctx.lineWidth = Math.max(1, radius * 0.006)
    ctx.strokeStyle = deep(0.4)
    arc(1)
    ctx.lineWidth = Math.max(2, radius * 0.016)
    ctx.strokeStyle = main(0.45 + 0.5 * glow)
    arc(Math.min(1, Math.max(0.004, value)))
  }

  gauge(cpu, 1)
  gauge(memory, -1)
}
