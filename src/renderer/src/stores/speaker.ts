import { create } from 'zustand'
import { isPiperVoice, SYSTEM_VOICE, type PiperVoiceId } from '@shared/voice'
import { createPlayer } from '@/lib/player'
import { readAhead } from '@/lib/speech'
import { useSystem } from './system'

/** Sentences prepared while another one plays, so there are no gaps. */
const AHEAD = 2
/** Sound from the loudspeakers can still be in the microphone this long after JAY stops. */
const AFTERGLOW_MS = 2500
const SAMPLE = 'Good evening. I’m JAY. Shall we build something?'

interface SpeakerState {
  /** Whether a sentence is playing, or paused halfway. */
  speaking: boolean
  /** Whether more is coming, also while the next sentence is still being made. */
  active: boolean
  error: string | null
  /** Gets ready to read a new reply aloud. */
  begin: () => void
  /** Takes the whole reply so far. Speaks what is new and complete. */
  follow: (reply: string, finished: boolean) => void
  /** Lets the user hear a voice. */
  preview: (voice?: PiperVoiceId) => void
  pause: () => void
  resume: () => void
  stop: () => void
}

type Say = () => Promise<void>

const player = createPlayer()
export const chime = player.chime
export const speakerShape = player.shape

/** The system's voices don't share their sound, so the core gets a beat for every word. */
let beat = { strength: 0, at: 0 }
const beatLevel = (): number => beat.strength * Math.exp((beat.at - performance.now()) / 160)

/** Read every frame by the animations, so it lives outside React state. */
export const speakerLevel = (): number => Math.max(player.level(), beatLevel())

/** What to use right now. Null when this computer has no voice at all. */
export function currentVoice(): { piper: PiperVoiceId } | { system: SpeechSynthesisVoice | null } | null {
  const { settings, voice } = useSystem.getState()
  const id = settings.voice.voice
  if (isPiperVoice(id) && voice?.installed.includes(id)) return { piper: id }
  const voices = speechSynthesis.getVoices()
  if (voices.length === 0) return null
  return { system: voices.find(({ voiceURI }) => `${SYSTEM_VOICE}:${voiceURI}` === id) ?? null }
}

function sayWithSystem(text: string, voice: SpeechSynthesisVoice | null): Promise<void> {
  const { speed, volume } = useSystem.getState().settings.voice
  const utterance = new SpeechSynthesisUtterance(text)
  if (voice) {
    utterance.voice = voice
    utterance.lang = voice.lang
  }
  utterance.rate = speed
  utterance.volume = volume
  utterance.onboundary = () => (beat = { strength: 0.7, at: performance.now() })
  return new Promise((resolve) => {
    utterance.onend = utterance.onerror = () => resolve()
    speechSynthesis.speak(utterance)
  })
}

export const useSpeaker = create<SpeakerState>()((set, get) => {
  let queue: string[] = []
  /** Sentences whose sound is being made. */
  let ready: Promise<Say>[] = []
  /** Rises with every new reply, so leftovers of the previous one notice they are late. */
  let round = 0
  let position = 0
  let following = false
  let playing = false
  let voiceId: PiperVoiceId | undefined

  const prepare = async (text: string): Promise<Say> => {
    const voice = voiceId ? { piper: voiceId } : currentVoice()
    if (!voice) return async () => undefined
    if ('system' in voice) return () => sayWithSystem(text, voice.system)
    const sound = await window.jay.voice.speak({ text, voice: voice.piper })
    return () => player.play(sound)
  }

  const fill = (): void => {
    while (ready.length < AHEAD) {
      const text = queue.shift()
      if (text === undefined) return
      const say = prepare(text)
      say.catch(() => undefined) // Reported when its turn comes.
      ready.push(say)
    }
  }

  async function play(): Promise<void> {
    if (playing) return
    const mine = round
    playing = true
    set({ active: true })
    try {
      for (;;) {
        fill()
        const next = ready.shift()
        if (!next) break
        const say = await next
        if (mine !== round) return
        fill()
        set({ speaking: true, error: null })
        await say()
        if (mine !== round) return
        spokenUntil = performance.now()
      }
    } catch (error) {
      if (mine !== round) return
      console.error('Speaking failed', error)
      queue = []
      ready = []
      following = false
      set({ error: 'JAY couldn’t use this voice. Try another one in Settings.' })
    }
    playing = false
    set({ speaking: false, active: false })
  }

  const reset = (): void => {
    round++
    queue = []
    ready = []
    position = 0
    playing = false
    following = false
    voiceId = undefined
    player.stop()
    // Chromium keeps a paused queue paused, also for whatever comes next.
    speechSynthesis.cancel()
    speechSynthesis.resume()
    if (get().active) set({ speaking: false, active: false })
  }

  return {
    speaking: false,
    active: false,
    error: null,

    begin: () => {
      reset()
      spoken = ''
      following = true
    },

    follow: (reply, finished) => {
      if (!following) return
      const { sentences, next } = readAhead(reply, position, finished)
      position = next
      if (finished) following = false
      if (sentences.length === 0) return
      queue.push(...sentences)
      spoken += ` ${sentences.join(' ')}`
      void play()
    },

    preview: (voice) => {
      reset()
      voiceId = voice
      queue = [SAMPLE]
      spoken = SAMPLE
      void play()
    },

    pause: () => {
      player.pause()
      speechSynthesis.pause()
    },
    resume: () => {
      player.resume()
      speechSynthesis.resume()
    },
    stop: () => {
      if (get().speaking) spokenUntil = performance.now()
      reset()
    }
  }
})

let spoken = ''
let spokenUntil = -Infinity

/** What the microphone could be picking up from the loudspeakers. */
export const recentlySpoken = (): string =>
  useSpeaker.getState().speaking || performance.now() - spokenUntil < AFTERGLOW_MS ? spoken : ''

/** Loads the voice while the user is still talking, so the answer doesn't have to wait for it. */
export function warmUp(): void {
  const voice = currentVoice()
  if (voice && 'piper' in voice) window.jay.voice.speak({ text: '', voice: voice.piper }).catch(() => undefined)
}

/** Milliseconds since JAY last made a sound. */
export const quietFor = (): number => performance.now() - spokenUntil

useSystem.subscribe(({ settings }, before) => {
  if (settings.voice.volume !== before.settings.voice.volume) player.setVolume(settings.voice.volume)
  if (settings.voice.voiceMuted && !before.settings.voice.voiceMuted) useSpeaker.getState().stop()
})
