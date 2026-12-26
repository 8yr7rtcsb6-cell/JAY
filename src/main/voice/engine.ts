/**
 * The speech process. The engines are native code, and a crash in there would
 * take JAY's window along if they ran in the main process.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { phonemize } from 'phonemizer'
import { KeywordSpotter, OfflineTts, Vad } from 'sherpa-onnx-node'
import { LISTEN_RATE, type Sound } from '@shared/voice'
import type { Detection } from './listener'
import { accentOf, toClauses } from './piper'
import type { EngineCalls, EngineRequest, EngineResponse } from './protocol'
import { WAKE_SPELLINGS } from './wake'

const WHISPER_THREADS = Math.min(6, availableParallelism())
const SPEECH_THREADS = Math.min(2, availableParallelism())
/**
 * Whisper normally looks at 30 seconds, in 1500 steps. Short sentences need fewer and
 * then finish twice as fast, but below 768 it starts to repeat itself.
 */
const STEPS_PER_SECOND = 50
const ALL_STEPS = 1500
const FEWEST_STEPS = 768
/**
 * Nobody speaks faster than this. Without a cap Whisper can get stuck on one sentence
 * for minutes. Other scripts than Latin need several tokens per character.
 */
const TOKENS_PER_SECOND = { en: 8, other: 20 }
/** Sound from just before someone was noticed speaking, a tenth of a second each. */
const PIECES_BEFORE_SPEECH = 6

interface WhisperContext {
  transcribeData: (
    samples: Float32Array,
    options: {
      language: string
      maxThreads: number
      audioCtx: number
      temperature: number
      temperatureInc: number
      maxTokens: number
      prompt?: string
    }
  ) => { promise: Promise<{ result: string }> }
  release: () => Promise<void>
}
interface WhisperModule {
  WhisperContext: new (options: { filePath: string; useGpu: boolean }) => WhisperContext | Promise<WhisperContext>
}

function createDetector(models: string): (samples: Float32Array) => Detection {
  const spellings = WAKE_SPELLINGS.map((spelling) => `${spelling} @HEY_JAY`).join('\n')
  const spotter = new KeywordSpotter({
    featConfig: { sampleRate: LISTEN_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(models, 'wake-encoder.onnx'),
        decoder: join(models, 'wake-decoder.onnx'),
        joiner: join(models, 'wake-joiner.onnx')
      },
      tokens: join(models, 'wake-tokens.txt'),
      numThreads: 1,
      provider: 'cpu'
    },
    maxActivePaths: 4,
    numTrailingBlanks: 1,
    keywordsScore: 1,
    keywordsThreshold: 0.1,
    keywordsBuf: spellings,
    keywordsBufSize: Buffer.byteLength(spellings)
  })
  const vad = new Vad(
    {
      sileroVad: {
        model: join(models, 'vad.onnx'),
        threshold: 0.5,
        minSilenceDuration: 0.2,
        minSpeechDuration: 0.1,
        windowSize: 512
      },
      sampleRate: LISTEN_RATE,
      numThreads: 1,
      provider: 'cpu'
    },
    10
  )
  let stream = spotter.createStream()
  let speaking = false
  let recent: Float32Array[] = []

  const spot = (samples: Float32Array): boolean => {
    let found = false
    stream.acceptWaveform({ samples, sampleRate: LISTEN_RATE })
    while (spotter.isReady(stream)) {
      spotter.decode(stream)
      if (!spotter.getResult(stream).keyword) continue
      found = true
      spotter.reset(stream)
    }
    return found
  }

  return (samples) => {
    vad.acceptWaveform(samples)
    // Only whether someone speaks matters here. The listener keeps the sound itself.
    while (!vad.isEmpty()) vad.pop()
    const speech = vad.isDetected()
    recent = [...recent, samples].slice(-PIECES_BEFORE_SPEECH)

    // The spotter misses about half of the calls after it has been listening for a while,
    // so it starts afresh whenever someone begins to speak. That also saves work in silence.
    let wake = false
    if (speech && !speaking) {
      stream = spotter.createStream()
      wake = [new Float32Array(LISTEN_RATE / 5), ...recent].map(spot).includes(true)
    } else if (speech) {
      wake = spot(samples)
    } else if (speaking) {
      // It decides a moment late, so give it some silence to finish with.
      wake = spot(new Float32Array(LISTEN_RATE / 2))
    }
    speaking = speech
    return { wake, speech }
  }
}

/** Keeps the most recently used model in memory, and only that one. */
function keepOne<Model>(
  load: (path: string) => Promise<Model>,
  release: (model: Model) => Promise<void>
): (path: string) => Promise<Model> {
  let current: { path: string; model: Promise<Model> } | null = null
  return async (path) => {
    if (current?.path === path) return current.model
    const previous = current
    const model = load(path)
    current = { path, model }
    if (previous) await previous.model.then(release, () => undefined)
    model.catch(() => {
      if (current?.model === model) current = null
    })
    return model
  }
}

const whisper = keepOne<WhisperContext>(
  async (path) => {
    const load = createRequire(import.meta.url)
    const { WhisperContext } = load(
      `@fugood/node-whisper-${process.platform}-${process.arch}`
    ) as WhisperModule
    // Only the macOS build can use the graphics chip. The others would need far bigger downloads.
    return new WhisperContext({ filePath: path, useGpu: process.platform === 'darwin' })
  },
  (context) => context.release()
)

const voice = keepOne<{ tts: OfflineTts; accent: string }>(
  async (folder) => ({
    accent: accentOf(readFileSync(join(folder, 'voice.json'), 'utf8')),
    tts: await OfflineTts.createAsync({
      model: {
        vits: { model: join(folder, 'model.onnx'), tokens: join(folder, 'tokens.txt') },
        numThreads: SPEECH_THREADS,
        provider: 'cpu'
      },
      maxNumSentences: 1
    })
  }),
  async () => undefined
)

async function transcribe({ samples, model, language, prompt }: EngineCalls['transcribe']['input']): Promise<string> {
  const context = await whisper(model)
  const seconds = samples.length / LISTEN_RATE
  const steps = (seconds + 1) * STEPS_PER_SECOND
  const pace = language === 'en' ? TOKENS_PER_SECOND.en : TOKENS_PER_SECOND.other
  const { result } = await context.transcribeData(samples, {
    language,
    maxThreads: WHISPER_THREADS,
    temperature: 0,
    // Trying again with more randomness costs seconds and rarely helps with a short sentence.
    temperatureInc: 0,
    maxTokens: Math.ceil(seconds * pace) + 8,
    audioCtx: Math.min(ALL_STEPS, Math.max(FEWEST_STEPS, Math.ceil(steps / 64) * 64)),
    ...(prompt ? { prompt } : {})
  }).promise
  return result
}

async function speak({ text, folder, speed }: EngineCalls['speak']['input']): Promise<Sound> {
  const { tts, accent } = await voice(folder)
  const spoken: string[] = []
  for (const { words, mark } of toClauses(text)) {
    spoken.push(`${(await phonemize(words, accent)).join(' ')}${mark}`)
  }
  const sounds = [...spoken.join(' ').normalize('NFD')].map((sound) => sound.codePointAt(0) ?? 0)
  if (sounds.length === 0) return { samples: new Float32Array(0), sampleRate: LISTEN_RATE }
  const { samples, sampleRate } = await tts.generateAsync({
    text,
    sid: 0,
    speed,
    // Electron forbids memory that lives outside its own heap.
    enableExternalBuffer: false,
    generationConfig: { speed, sid: 0, silenceScale: 0.2, phonemeCodepoints: [sounds] }
  })
  return { samples, sampleRate }
}

let detector: ((samples: Float32Array) => Detection) | null = null

function run(request: EngineRequest): unknown {
  switch (request.call) {
    case 'detect':
      detector ??= createDetector(request.input.models)
      return detector(request.input.samples)
    case 'transcribe':
      return transcribe(request.input)
    case 'speak':
      return speak(request.input)
  }
}

process.parentPort.on('message', ({ data }: { data: EngineRequest }) => {
  const answer = (response: EngineResponse): void => process.parentPort.postMessage(response)
  const { id } = data
  Promise.resolve()
    .then(() => run(data))
    .then(
      (output) => answer({ id, output }),
      (error: unknown) => answer({ id, error: error instanceof Error ? error.message : String(error) })
    )
})
