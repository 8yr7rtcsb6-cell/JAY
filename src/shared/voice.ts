/** Speech recognition models, all whisper.cpp files. */
export const WHISPER_MODELS = [
  { id: 'whisper-tiny', name: 'Fast', bytes: 32_152_673, about: 'For older computers. Makes more mistakes.' },
  { id: 'whisper-base', name: 'Balanced', bytes: 59_707_625, about: 'Right for most computers.' },
  { id: 'whisper-small', name: 'Accurate', bytes: 190_085_487, about: 'Understands more, but answers later.' }
] as const
export type WhisperModelId = (typeof WHISPER_MODELS)[number]['id']

/**
 * Piper voices whose recordings are free to use for any purpose. Many other
 * Piper voices forbid commercial use, so check the model card before adding one.
 */
export const PIPER_VOICES = [
  { id: 'cori', name: 'Cori', about: 'British woman', licence: 'CC BY 4.0', bytes: 63_221_984 },
  { id: 'alba', name: 'Alba', about: 'Scottish woman', licence: 'CC BY 4.0', bytes: 63_221_984 },
  { id: 'northern', name: 'Northern', about: 'British man', licence: 'CC BY-SA 4.0', bytes: 63_221_984 },
  { id: 'kristin', name: 'Kristin', about: 'American woman', licence: 'Public domain', bytes: 63_531_379 },
  { id: 'joe', name: 'Joe', about: 'American man', licence: 'CC0', bytes: 63_221_984 },
  { id: 'john', name: 'John', about: 'American man', licence: 'Public domain', bytes: 63_531_379 },
  { id: 'norman', name: 'Norman', about: 'American man', licence: 'Public domain', bytes: 63_531_379 }
] as const
export type PiperVoiceId = (typeof PIPER_VOICES)[number]['id']

/** Anything the voice features can download. */
export type VoiceFileId = WhisperModelId | PiperVoiceId
export const VOICE_FILE_IDS: readonly VoiceFileId[] = [
  ...WHISPER_MODELS.map(({ id }) => id),
  ...PIPER_VOICES.map(({ id }) => id)
]
export const isPiperVoice = (id: string): id is PiperVoiceId =>
  PIPER_VOICES.some((voice) => voice.id === id)

/** `system`, or `system:` with the address of one voice of the operating system. */
export const SYSTEM_VOICE = 'system'

/** What people can speak. Letting Whisper guess takes about twice as long. */
export const SPOKEN_LANGUAGES = [
  ['en', 'English'],
  ['auto', 'Detect automatically'],
  ['ar', 'Arabic'],
  ['bn', 'Bengali'],
  ['zh', 'Chinese'],
  ['nl', 'Dutch'],
  ['fr', 'French'],
  ['de', 'German'],
  ['hi', 'Hindi'],
  ['id', 'Indonesian'],
  ['it', 'Italian'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['pl', 'Polish'],
  ['pt', 'Portuguese'],
  ['ru', 'Russian'],
  ['es', 'Spanish'],
  ['tr', 'Turkish'],
  ['uk', 'Ukrainian'],
  ['ur', 'Urdu'],
  ['vi', 'Vietnamese']
] as const

export const SPOKEN_REPLIES = ['never', 'spoken', 'always'] as const
export type SpokenReplies = (typeof SPOKEN_REPLIES)[number]

export const SPEED_RANGE = { min: 0.6, max: 1.8 } as const

export interface VoiceSettings {
  /** Keep the microphone on and wait for "Hey JAY". Off until the user switches it on. */
  wake: boolean
  /** Send as soon as the user pauses. Otherwise the text waits in the message box. */
  autoSend: boolean
  /** Speaking while JAY speaks interrupts it. Otherwise only "Hey JAY" does. */
  talkOver: boolean
  microphoneMuted: boolean
  /** Which replies are read aloud: none, those to spoken messages, or all. */
  replies: SpokenReplies
  voiceMuted: boolean
  voice: string
  speed: number
  /** 0 to 1 */
  volume: number
  language: string
  /** A Whisper model on this computer, or the user's own whisper.cpp server. */
  recogniser: WhisperModelId | 'server'
}

/**
 * How closely the main process listens.
 * - `off`: not at all.
 * - `wake`: only for "Hey JAY".
 * - `talk`: to everything, because it is the user's turn.
 * - `reply`: JAY is thinking or speaking, and the user may interrupt.
 */
export const LISTEN_MODES = ['off', 'wake', 'talk', 'reply'] as const
export type ListenMode = (typeof LISTEN_MODES)[number]

export type VoiceEvent =
  /** Something that sounds like "Hey JAY". Whisper confirms or rejects it a moment later. */
  | { type: 'wake' }
  | { type: 'speech' }
  /** The speaker paused, and Whisper is working on it. */
  | { type: 'transcribing' }
  /** `text` leaves out "Hey JAY", so it is empty when nothing else was said. */
  | { type: 'heard'; text: string; called: boolean }
  | { type: 'nothing' }
  /** Nobody said anything during their turn. */
  | { type: 'timeout' }
  | { type: 'error'; message: string }

export interface VoiceStatus {
  installed: VoiceFileId[]
  /** Whether the user's own whisper.cpp server answers. Only checked when it is chosen. */
  serverOnline: boolean
}

/** Progress of the one voice download that can run at a time. */
export interface VoiceDownload {
  id: VoiceFileId
  completed: number
  total: number
}

/** Mono sound, -1 to 1. */
export interface Sound {
  samples: Float32Array
  sampleRate: number
}

export interface SpeakRequest {
  text: string
  /** Leave out to use the voice from the settings. */
  voice?: PiperVoiceId
}
/** The rate Whisper and the detectors expect. */
export const LISTEN_RATE = 16_000
export const MAX_SPOKEN_LENGTH = 1_000
