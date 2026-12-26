import { LISTEN_RATE, type ListenMode, type VoiceEvent } from '@shared/voice'
import { splitCall } from './wake'

const seconds = (count: number): number => count * LISTEN_RATE

/** A pause this long ends what someone is saying. */
const PAUSE = seconds(0.8)
/** The detectors need a moment, so a recording starts a little before they react. */
const BEFORE_CALL = seconds(2)
const BEFORE_SPEECH = seconds(0.6)
/** While JAY speaks, a cough or a leftover echo must not count as an interruption. */
const INTERRUPT_AFTER = seconds(0.4)
const PATIENCE = seconds(8)
const LONGEST = seconds(120)

export interface Detection {
  /** Something like "Hey JAY" just ended. */
  wake: boolean
  /** Someone is speaking right now. */
  speech: boolean
}

interface Dependencies {
  detect: (samples: Float32Array) => Promise<Detection>
  /** `called` says that the recording should start with "Hey JAY". */
  transcribe: (samples: Float32Array, called: boolean) => Promise<string>
  emit: (event: VoiceEvent) => void
}

export interface Listener {
  setMode: (mode: ListenMode) => void
  /** Takes the next piece of the microphone's sound, in order. */
  feed: (samples: Float32Array) => Promise<void>
}

interface Recording {
  pieces: Float32Array[]
  length: number
  quiet: number
  called: boolean
  /** Only "Hey JAY" gives JAY the right to use this recording. */
  needsCall: boolean
}

function join(pieces: Float32Array[]): Float32Array {
  const whole = new Float32Array(pieces.reduce((length, piece) => length + piece.length, 0))
  let offset = 0
  for (const piece of pieces) {
    whole.set(piece, offset)
    offset += piece.length
  }
  return whole
}

/**
 * Decides from a stream of sound when someone talks to JAY. It keeps only the
 * last two seconds, unless a call or the user's turn starts a recording, and
 * a recording is gone as soon as Whisper has read it.
 */
export function createListener({ detect, transcribe, emit }: Dependencies): Listener {
  let mode: ListenMode = 'off'
  let recent: Float32Array[] = []
  let recording: Recording | null = null
  let speaking = 0
  let waited = 0
  /** After "Hey JAY" and a pause the question may follow before Whisper has confirmed the call. */
  let unconfirmed = false
  /** Rises when everything heard so far no longer matters. */
  let round = 0
  let queue: Promise<unknown> = Promise.resolve()

  const forget = (): void => {
    round++
    recording = null
    unconfirmed = false
    speaking = waited = 0
  }

  const record = (before: number, called: boolean, needsCall: boolean): void => {
    const pieces: Float32Array[] = []
    let length = 0
    for (const piece of recent.toReversed()) {
      if (length >= before) break
      pieces.unshift(piece)
      length += piece.length
    }
    recording = { pieces, length, quiet: 0, called, needsCall }
    waited = speaking = 0
  }

  async function read({ pieces, called, needsCall }: Recording, startedIn: number): Promise<void> {
    if (startedIn !== round) return
    let event: VoiceEvent
    try {
      const call = splitCall(await transcribe(join(pieces), called))
      // Words like "G" only mean a call when the detector heard one too.
      const isCall = called && call.called
      if (needsCall && !isCall) event = { type: 'nothing' }
      else if (isCall || call.rest) event = { type: 'heard', text: call.rest, called: isCall }
      else event = { type: 'nothing' }
    } catch (error) {
      event = { type: 'error', message: error instanceof Error ? error.message : String(error) }
    }
    if (startedIn !== round) return
    if (unconfirmed) {
      unconfirmed = false
      if (event.type !== 'heard') forget()
    }
    emit(event)
  }

  const finish = (done: Recording): void => {
    recording = null
    emit({ type: 'transcribing' })
    if (done.needsCall) {
      unconfirmed = true
      waited = 0
    }
    const startedIn = round
    queue = queue.then(() => read(done, startedIn))
  }

  async function hear(samples: Float32Array): Promise<void> {
    if (mode === 'off') return
    const { wake, speech } = await detect(samples)
    // The mode can have changed in the meantime.
    if ((mode as ListenMode) === 'off') return

    recent.push(samples)
    let kept = recent.reduce((length, piece) => length + piece.length, 0)
    while (recent[0] && kept - recent[0].length >= BEFORE_CALL) kept -= recent.shift()?.length ?? 0

    if (recording) {
      recording.pieces.push(samples)
      recording.length += samples.length
      recording.quiet = speech ? 0 : recording.quiet + samples.length
      if (wake && !recording.called) {
        recording.called = true
        emit({ type: 'wake' })
      }
      if (recording.quiet >= PAUSE || recording.length >= LONGEST) finish(recording)
      return
    }

    const turn = mode === 'talk' || unconfirmed
    if (wake) {
      record(BEFORE_CALL, true, mode === 'wake' && !unconfirmed)
      emit({ type: 'wake' })
    } else if (turn && speech) {
      record(BEFORE_SPEECH, false, false)
      emit({ type: 'speech' })
    } else if (mode === 'reply') {
      speaking = speech ? speaking + samples.length : 0
      if (speaking < INTERRUPT_AFTER) return
      record(BEFORE_SPEECH + INTERRUPT_AFTER, false, false)
      emit({ type: 'speech' })
    } else if (mode === 'talk') {
      waited += samples.length
      if (waited < PATIENCE) return
      waited = 0
      emit({ type: 'timeout' })
    }
  }

  let hearing: Promise<void> = Promise.resolve()
  return {
    setMode(next) {
      if (next === mode) return
      mode = next
      if (next === 'off') {
        forget()
        recent = []
      } else if (next === 'wake') {
        forget()
      }
      waited = speaking = 0
    },
    feed(samples) {
      const run = hearing.then(() => hear(samples))
      hearing = run.catch(() => undefined)
      return run
    }
  }
}
