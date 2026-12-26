import { create } from 'zustand'
import type { ListenMode, VoiceEvent, VoiceSettings } from '@shared/voice'
import { openMicrophone, type Capture } from '@/lib/capture'
import { describeMediaError } from '@/lib/media'
import { isEcho, spokenOrder } from '@/lib/speech'
import { useChat } from './chat'
import { chime, currentVoice, quietFor, recentlySpoken, useSpeaker, warmUp } from './speaker'
import { useSystem } from './system'

/** Lets the room go quiet after JAY speaks, before it listens again. */
const SETTLE_MS = 350

interface VoiceState {
  /** Whether JAY and the user are talking. It ends after a while without a word. */
  talking: boolean
  /** What the listener is doing with the sound. */
  hearing: 'nothing' | 'speech' | 'words'
  /** Whether the microphone is really open. */
  open: boolean
  error: string | null
  /** The user wants to talk, but there is no speech recognition yet. */
  needsSetup: boolean
  start: () => void
  /** Ends the conversation, and whatever JAY is saying. */
  end: () => void
  toggleMicrophone: () => void
  dismissSetup: () => void
  receive: (event: VoiceEvent) => void
}

let capture: Capture | null = null
/** Read every frame by the animations, so it lives outside React state. */
export const microphoneLevel = (): number => capture?.level() ?? 0

const voiceSettings = (): VoiceSettings => useSystem.getState().settings.voice

/** Whether something on this computer can turn speech into text. */
export function canTranscribe(): boolean {
  const { settings, voice } = useSystem.getState()
  const { recogniser } = settings.voice
  return recogniser === 'server' ? !!voice?.serverOnline : !!voice?.installed.includes(recogniser)
}

export const useVoice = create<VoiceState>()((set) => ({
  talking: false,
  hearing: 'nothing',
  open: false,
  error: null,
  needsSetup: false,

  start: () => {
    if (!useSystem.getState().settings.allowMicrophone) {
      set({ error: 'You switched the microphone off in Settings, under Privacy.' })
      return
    }
    if (!canTranscribe()) {
      set({ needsSetup: true, error: null })
      return
    }
    useSpeaker.getState().stop()
    blocked = false
    set({ talking: true, hearing: 'nothing', error: null, needsSetup: false })
    if (voiceSettings().microphoneMuted) void useSystem.getState().updateVoice({ microphoneMuted: false })
    sync()
  },

  end: () => {
    waiting = null
    useChat.getState().stop()
    set({ talking: false, hearing: 'nothing' })
    sync()
  },

  toggleMicrophone: () => {
    blocked = false
    void useSystem.getState().updateVoice({ microphoneMuted: !voiceSettings().microphoneMuted })
  },

  dismissSetup: () => set({ needsSetup: false }),

  receive: (event) => {
    const speaker = useSpeaker.getState()
    switch (event.type) {
      case 'wake':
      case 'speech':
        // Only a pause for now. A cough or an echo shouldn't cost the rest of the answer.
        speaker.pause()
        if (willRead(true)) warmUp()
        set({ hearing: 'speech', error: null })
        break
      case 'transcribing':
        set({ hearing: 'words' })
        break
      case 'heard':
        set({ hearing: 'nothing' })
        understand(event.text, event.called)
        break
      case 'nothing':
        set({ hearing: 'nothing' })
        speaker.resume()
        break
      case 'timeout':
        set({ talking: false, hearing: 'nothing' })
        break
      case 'error':
        speaker.resume()
        set({ talking: false, hearing: 'nothing', error: event.message })
        // Listening on would only repeat the error.
        blocked = true
        break
    }
    sync()
  }
}))

/** Message that waits until the interrupted reply has really ended. */
let waiting: string | null = null
/** Whether the next question was spoken, and so gets a spoken answer. */
let askedAloud = false
/** Reply that is being read aloud. */
let readingId: string | null = null
/** Set after a failure, so JAY doesn't keep trying to open a microphone it can't have. */
let blocked = false

function understand(text: string, called: boolean): void {
  const chat = useChat.getState()
  if (!called && isEcho(text, recentlySpoken())) {
    useSpeaker.getState().resume()
    return
  }
  const order = spokenOrder(text)
  if (order || !text) {
    chat.stop()
    useVoice.setState({ talking: order !== 'goodbye' })
    if (!text) chime()
    return
  }
  if (!voiceSettings().autoSend) {
    chat.stop()
    const { draft } = chat
    chat.setDraft(draft.trim() ? `${draft.trimEnd()} ${text}` : text)
    useVoice.setState({ talking: false })
    return
  }
  useVoice.setState({ talking: true })
  waiting = text
  if (chat.activeId) chat.stop()
  else sendWaiting()
}

function sendWaiting(): void {
  const text = waiting
  if (!text) return
  waiting = null
  askedAloud = true
  void useChat.getState().ask(text, { spoken: willRead(true) })
}

/** Whether a reply should be read aloud. */
function willRead(aloud: boolean): boolean {
  const { replies, voiceMuted } = voiceSettings()
  if (voiceMuted || replies === 'never' || !currentVoice()) return false
  return aloud || replies === 'always'
}

function wantedMode(): ListenMode {
  const { microphoneMuted, wake, talkOver } = voiceSettings()
  if (microphoneMuted || blocked || !useSystem.getState().settings.allowMicrophone) return 'off'
  if (useVoice.getState().talking) {
    const busy = useChat.getState().activeId !== null || useSpeaker.getState().active || waiting !== null
    if (!busy) return 'talk'
    return talkOver ? 'reply' : 'wake'
  }
  return wake && canTranscribe() ? 'wake' : 'off'
}

let mode: ListenMode = 'off'
let settling = 0

/** Brings the listener and the microphone in line with what is going on. */
function sync(): void {
  const next = wantedMode()
  clearTimeout(settling)
  if (next === mode) return
  if (next === 'talk' && quietFor() < SETTLE_MS) {
    settling = window.setTimeout(sync, SETTLE_MS)
    return
  }
  mode = next
  void window.jay.voice.listen(next)
  if (next === 'off') close()
  else void open()
}

/** Rises whenever the microphone should close, also while it is still opening. */
let opening = 0
let isOpening = false

async function open(): Promise<void> {
  if (capture || isOpening) return
  isOpening = true
  const mine = opening
  try {
    const opened = await openMicrophone(
      useSystem.getState().settings.microphoneId,
      window.jay.voice.sound,
      () => fail('The microphone was disconnected.')
    )
    if (mine !== opening) return opened.close()
    capture = opened
    useVoice.setState({ open: true })
  } catch (error) {
    if (mine === opening) fail(describeMediaError(error, 'microphone'))
  } finally {
    isOpening = false
    if (mine !== opening && mode !== 'off') void open()
  }
}

function close(): void {
  opening++
  capture?.close()
  capture = null
  useVoice.setState({ open: false, hearing: 'nothing' })
}

function fail(message: string): void {
  blocked = true
  useVoice.setState({ talking: false, hearing: 'nothing', error: message })
  sync()
}

useChat.subscribe((state, before) => {
  if (state.activeId && state.activeId !== before.activeId) {
    readingId = willRead(askedAloud) ? state.activeId : null
    askedAloud = false
    if (readingId) useSpeaker.getState().begin()
  }
  if (readingId) {
    const finished = state.activeId !== readingId
    const reply = state.messages.find(({ id }) => id === readingId)
    if (reply) {
      const { content, error } = reply
      useSpeaker.getState().follow(error ? `${content}\n${error.message}` : content, finished)
    }
    if (finished) readingId = null
  }
  if (!state.activeId && before.activeId) sendWaiting()
  sync()
})
useSpeaker.subscribe(sync)
useSystem.subscribe(({ settings, voice }, before) => {
  const { wake, microphoneMuted } = settings.voice
  const old = before.settings.voice
  // Changing these is a fresh start after a failure.
  if (wake !== old.wake || microphoneMuted !== old.microphoneMuted) blocked = false
  if (settings.microphoneId !== before.settings.microphoneId) {
    blocked = false
    if (capture) {
      close()
      void open()
    }
  }
  if (microphoneMuted && !old.microphoneMuted) useVoice.setState({ talking: false })
  const { allowMicrophone } = settings
  if (!allowMicrophone && useVoice.getState().talking) useVoice.setState({ talking: false, hearing: 'nothing' })
  if (allowMicrophone !== before.settings.allowMicrophone || settings.voice !== old || voice !== before.voice) sync()
})
navigator.mediaDevices.addEventListener('devicechange', () => {
  if (!voiceSettings().wake) return
  blocked = false
  sync()
})
