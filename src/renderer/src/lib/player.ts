import type { Sound } from '@shared/voice'
import { loudness } from './level'

export interface Player {
  /** Resolves when the sound has been played, or stopped. */
  play: (sound: Sound) => Promise<void>
  /** Two soft notes that say "I'm listening". */
  chime: () => void
  setVolume: (volume: number) => void
  pause: () => void
  resume: () => void
  stop: () => void
  /** Loudness right now, 0 to 1. */
  level: () => number
  /** Fills `target` with the shape of the sound right now. */
  shape: (target: Float32Array<ArrayBuffer>) => void
}

/** Plays sound through Web Audio, so the AI core can move with the real signal. */
export function createPlayer(): Player {
  let nodes: { context: AudioContext; volume: GainNode; analyser: AnalyserNode } | null = null
  let current: AudioBufferSourceNode | null = null
  let volume = 1
  const wave = new Float32Array(1024)

  // Opened on first use, because an open output keeps the sound hardware awake.
  const open = (): NonNullable<typeof nodes> => {
    if (nodes) return nodes
    const context = new AudioContext()
    const gain = context.createGain()
    gain.gain.value = volume
    const analyser = context.createAnalyser()
    analyser.fftSize = wave.length
    // Measured before the volume, so a quiet voice still moves the core.
    analyser.connect(gain).connect(context.destination)
    nodes = { context, volume: gain, analyser }
    return nodes
  }

  return {
    play({ samples, sampleRate }) {
      const { context, analyser } = open()
      if (samples.length === 0) return Promise.resolve()
      const buffer = context.createBuffer(1, samples.length, sampleRate)
      buffer.copyToChannel(new Float32Array(samples), 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(analyser)
      current = source
      return new Promise((resolve) => {
        source.onended = () => {
          if (current === source) current = null
          resolve()
        }
        source.start()
      })
    },
    chime() {
      const { context, volume: output } = open()
      for (const [index, frequency] of [660, 990].entries()) {
        const start = context.currentTime + index * 0.09
        const tone = context.createOscillator()
        const envelope = context.createGain()
        tone.frequency.value = frequency
        envelope.gain.setValueAtTime(0, start)
        envelope.gain.linearRampToValueAtTime(0.08, start + 0.015)
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.28)
        tone.connect(envelope).connect(output)
        tone.start(start)
        tone.stop(start + 0.3)
      }
    },
    setVolume(next) {
      volume = next
      nodes?.volume.gain.setTargetAtTime(next, nodes.context.currentTime, 0.02)
    },
    // Opens the output if needed, so a reply that starts during the pause waits too.
    pause: () => void open().context.suspend(),
    resume: () => void nodes?.context.resume(),
    stop() {
      current?.stop()
      current = null
      void nodes?.context.resume()
    },
    level: () => (nodes && current ? loudness(nodes.analyser, wave) : 0),
    shape(target) {
      if (nodes && current) nodes.analyser.getFloatTimeDomainData(target)
      else target.fill(0)
    }
  }
}
