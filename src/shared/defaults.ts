import type { Settings } from './types'

export const DEFAULT_SETTINGS: Settings = {
  mode: 'eco',
  smart: { pinned: '', authorised: [], fallback: 'local' },
  endpoint: 'http://127.0.0.1:11434',
  speechEndpoint: 'http://127.0.0.1:8080',
  cameraId: '',
  cameraResolution: '720p',
  cameraMirrored: true,
  microphoneId: '',
  split: 0.52,
  model: '',
  voice: {
    wake: false,
    autoSend: true,
    talkOver: true,
    microphoneMuted: false,
    replies: 'spoken',
    voiceMuted: false,
    voice: 'cori',
    speed: 1,
    volume: 1,
    language: 'en',
    recogniser: 'whisper-base'
  },
  hands: {
    enabled: false,
    control: false,
    skeleton: true,
    smoothing: 0.5,
    sensitivity: 0.5,
    detection: 0.5,
    tracking: 0.5,
    card: false,
    gestures: { turn: true, resize: true, highlight: true, turnSpeed: 1, use: 'both', palm: 'nothing' },
    calibration: null
  },
  shareMemories: false,
  recall: true,
  suggestMemories: true,
  localOnly: false,
  autoUpdate: true,
  cloudCopy: { auto: false, kinds: ['conversations', 'memories', 'projects', 'councils', 'designs'] },
  allowCamera: true,
  allowMicrophone: true,
  personality: { manner: 'jay', humour: 'some', length: 'fitting', callMe: '', wishes: '' },
  look: { theme: 'midnight', textSize: 'normal', calm: false },
  quality: 'auto',
  shortcuts: {},
  setupDone: false,
  council: { seats: {}, chair: '' }
}

/** Apache-2.0 licensed and small enough for most laptops. */
export const RECOMMENDED_MODEL = 'qwen3:4b'
/** Also Apache-2.0. Gives JAY Council a second opinion from another maker. */
export const SECOND_MODEL = 'mistral:7b'
/** Apache-2.0 too, and can look at pictures. */
export const RECOMMENDED_VISION_MODEL = 'qwen3-vl:4b'
