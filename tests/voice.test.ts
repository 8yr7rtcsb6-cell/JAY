import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { LISTEN_RATE, PIPER_VOICES, WHISPER_MODELS, type VoiceEvent, type VoiceFileId } from '@shared/voice'
import { isEcho, readAhead, spokenOrder, toSpokenText } from '@/lib/speech'
import { buildSystemPrompt } from '../src/main/assistant/persona'
import { parseSettingsPatch, parseSound, parseSpeakRequest } from '../src/main/ipc/validate'
import { createSettingsStore } from '../src/main/services/settings'
import { createSpeechEngine, type EngineProcess } from '../src/main/voice/client'
import { createVoiceFiles, REMOTE_FILES, type RemoteFile } from '../src/main/voice/files'
import { createListener, type Detection, type Listener } from '../src/main/voice/listener'
import { prepareVoice, toClauses } from '../src/main/voice/piper'
import { cleanTranscript } from '../src/main/voice/voice'
import { splitCall } from '../src/main/voice/wake'
import { plainFile } from './safe'

describe('hey JAY', () => {
  it.each([
    ['Hey JAY, what time is it?', 'what time is it?'],
    ['Hey, Jay. Stop.', 'Stop.'],
    ['Heeji.', ''],
    ['Hey G, what is the weather like?', 'what is the weather like?'],
    ['I told her. Hey JAY! Open the pod bay doors.', 'Open the pod bay doors.']
  ])('finds the call in %s', (text, rest) => {
    expect(splitCall(text)).toEqual({ called: true, rest })
  })

  it.each(['Hey Jake, come here.', 'Hey James.', 'Hey Jane, how are you?', 'They agreed.', 'Hey Google'])(
    'does not answer to %s',
    (text) => expect(splitCall(text).called).toBe(false)
  )
})

describe('listener', () => {
  const PIECE = LISTEN_RATE / 10
  /** Plays a script, one letter per tenth of a second: `s` speech, `w` the wake word, `.` silence. */
  function setup(transcripts: string[]): {
    listener: Listener
    events: VoiceEvent[]
    play: (script: string) => Promise<void>
    recordings: { seconds: number; called: boolean }[]
  } {
    const events: VoiceEvent[] = []
    const recordings: { seconds: number; called: boolean }[] = []
    let now: Detection = { wake: false, speech: false }
    const listener = createListener({
      detect: async () => now,
      transcribe: async (samples, called) => {
        recordings.push({ seconds: samples.length / LISTEN_RATE, called })
        return transcripts.shift() ?? ''
      },
      emit: (event) => events.push(event)
    })
    const play = async (script: string): Promise<void> => {
      for (const letter of script) {
        now = { wake: letter === 'w', speech: letter !== '.' }
        await listener.feed(new Float32Array(PIECE))
      }
      await vi.waitFor(() => undefined)
    }
    return { listener, events, play, recordings }
  }
  const types = (events: VoiceEvent[]): string[] => events.map(({ type }) => type)
  const PAUSE = '.........'

  it('hears nothing at all while it is off', async () => {
    const { events, play } = setup(['x'])
    await play(`ssswsss${PAUSE}`)
    expect(events).toEqual([])
  })

  it('ignores a conversation in the room until it hears its name', async () => {
    const { listener, events, play, recordings } = setup(['Hey JAY, what time is it?'])
    listener.setMode('wake')
    await play(`ssssssssss${PAUSE}ssss${PAUSE}`)
    expect(events).toEqual([])
    expect(recordings).toEqual([])
    await play(`sswssssss${PAUSE}`)
    expect(events).toEqual([
      { type: 'wake' },
      { type: 'transcribing' },
      { type: 'heard', text: 'what time is it?', called: true }
    ])
    // The recording reaches back far enough to contain "Hey".
    expect(recordings[0]?.called).toBe(true)
    expect(recordings[0]?.seconds).toBeGreaterThan(2.5)
  })

  it('drops what was said when Whisper finds no call', async () => {
    const { listener, events, play, recordings } = setup(['Hey Jake, come here.', 'our secret'])
    listener.setMode('wake')
    await play(`sswsss${PAUSE}`)
    expect(types(events)).toEqual(['wake', 'transcribing', 'nothing'])
    await play(`ssssss${PAUSE}`)
    expect(recordings).toHaveLength(1)
  })

  it('keeps listening after a bare "Hey JAY"', async () => {
    const { listener, events, play } = setup(['Hey JAY.', 'Tell me a joke.'])
    listener.setMode('wake')
    await play(`ssw${PAUSE}`)
    listener.setMode('talk') // what the interface does when it hears its name
    await play(`sssss${PAUSE}`)
    expect(events.filter(({ type }) => type === 'heard')).toEqual([
      { type: 'heard', text: '', called: true },
      { type: 'heard', text: 'Tell me a joke.', called: false }
    ])
  })

  it('waits for the end of a sentence, also across a short pause', async () => {
    const { listener, events, play } = setup(['One thing. And another.'])
    listener.setMode('talk')
    await play(`sssss....sssss${PAUSE}`)
    expect(types(events)).toEqual(['speech', 'transcribing', 'heard'])
  })

  it('gives up when nobody speaks', async () => {
    const { listener, events, play } = setup([])
    listener.setMode('talk')
    await play('.'.repeat(81))
    expect(types(events)).toEqual(['timeout'])
  })

  it('is not interrupted by a cough', async () => {
    const { listener, events, play } = setup(['Wait.'])
    listener.setMode('reply')
    await play(`ss${PAUSE}`)
    expect(events).toEqual([])
    await play(`ssssss${PAUSE}`)
    expect(types(events)).toEqual(['speech', 'transcribing', 'heard'])
  })

  it('forgets a recording when the microphone goes off', async () => {
    const { listener, events, play, recordings } = setup(['x'])
    listener.setMode('talk')
    await play('ssss')
    listener.setMode('off')
    await play(PAUSE)
    expect(types(events)).toEqual(['speech'])
    expect(recordings).toEqual([])
  })
})

describe('spoken text', () => {
  it('leaves out what only makes sense on screen', () => {
    expect(toSpokenText('## **Hello** there 🙂')).toBe('Hello there')
    expect(toSpokenText('- See [the docs](https://example.com) or https://example.com/x')).toBe(
      'See the docs or the link on screen'
    )
    expect(cleanTranscript(' [BLANK_AUDIO] Hi (door closes) there ')).toBe('Hi there')
  })

  it('removes what Whisper repeats when it gets stuck', () => {
    expect(cleanTranscript('Hey JAY, tell me a joke. Hey JAY, tell me a joke. Hey JAY, tell')).toBe('Hey JAY, tell me a joke.')
    expect(cleanTranscript('Save it. Then save the copy. Save it.')).toBe('Save it. Then save the copy. Save it.')
  })

  it('reads a reply sentence by sentence while it is still being written', () => {
    const reply = 'It is 3.5 metres. Dr. Smith agrees. And th'
    const { sentences, next } = readAhead(reply, 0, false)
    expect(sentences).toEqual(['It is 3.5 metres.', 'Dr. Smith agrees.'])
    expect(readAhead(`${reply}en some`, next, true).sentences).toEqual(['And then some'])
  })

  it('announces code and tables, and waits until they are complete', () => {
    const start = 'Try this:\n\n```js\nconst a = 1. '
    const first = readAhead(start, 0, false)
    expect(first.sentences).toEqual(['Try this:'])
    const whole = `${start}\n\`\`\`\n\nDone.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n1. First one.\n2. Second one.`
    expect(readAhead(whole, first.next, true).sentences).toEqual([
      'The code is on screen.',
      'Done.',
      'The table is on screen.',
      'First one.',
      'Second one.'
    ])
  })

  it('gives the same sentences however the reply is cut into tokens', () => {
    const reply =
      'Yes. Use a stream:\n\n```ts\nread()\n```\n\n| a |\n|---|\n| 1 |\n\n1. **One.** Then e.g. two.\n2. Three!\n\nGood luck.'
    const whole = readAhead(reply, 0, true).sentences
    let position = 0
    const pieces: string[] = []
    for (let end = 1; end <= reply.length; end++) {
      const step = readAhead(reply.slice(0, end), position, end === reply.length)
      pieces.push(...step.sentences)
      position = step.next
    }
    expect(pieces).toEqual(whole)
  })

  it('tells its own voice from a person', () => {
    const spoken = 'Stream the file and process it row by row. Your service crashes because of memory.'
    expect(isEcho('process it row by row', spoken)).toBe(true)
    expect(isEcho('What about a database?', spoken)).toBe(false)
    expect(isEcho('Stop', spoken)).toBe(false)
  })

  it('understands short orders, but only on their own', () => {
    expect(spokenOrder('Stop.')).toBe('stop')
    expect(spokenOrder('That’s enough, thanks.'.replace('’', "'"))).toBe('stop')
    expect(spokenOrder('Thank you, JAY.')).toBe('goodbye')
    expect(spokenOrder('Stop the server when it is idle')).toBeNull()
    expect(spokenOrder('How do I stop a process?')).toBeNull()
  })

  it('asks the model for speakable replies only when someone will hear them', () => {
    const context = { model: 'm', memories: [], shareMemories: false, now: new Date(0) }
    expect(buildSystemPrompt({ ...context, spoken: true })).toContain('read aloud')
    expect(buildSystemPrompt(context)).not.toContain('read aloud')
  })
})

describe('Piper voices', () => {
  const config = JSON.stringify({
    audio: { sample_rate: 22050 },
    espeak: { voice: 'en-gb-x-rp' },
    num_speakers: 1,
    phoneme_id_map: { _: [0], ' ': [3], a: [14], aɪ: [161] }
  })

  it('adds the settings that sherpa-onnx looks for inside the model', () => {
    const { metadata, tokens } = prepareVoice(config)
    expect(tokens).toBe('_ 0\n  3\na 14\n')
    // Field 14 with length, then the key and the value as fields 1 and 2.
    const text = 'sample_rate'
    const at = metadata.indexOf(text)
    expect([...metadata.subarray(at - 4, at)]).toEqual([(14 << 3) | 2, text.length + 9, (1 << 3) | 2, text.length])
    expect(metadata.subarray(at + text.length + 2, at + text.length + 7).toString()).toBe('22050')
  })

  it('keeps the punctuation that gives a sentence its melody', () => {
    expect(toClauses('Well, it costs $20. Really?!')).toEqual([
      { words: 'Well', mark: ',' },
      { words: 'it costs 20 dollars', mark: '.' },
      { words: 'Really', mark: '?' }
    ])
  })
})

describe('downloads', () => {
  const body = Buffer.from('not really a model')
  const sha256 = createHash('sha256').update(body).digest('hex')
  let server: Server
  let url = ''
  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/slow') return void response.write('n')
      response.end(body)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    url = typeof address === 'object' && address ? `http://127.0.0.1:${address.port}` : ''
  })
  afterAll(() => {
    server.closeAllConnections()
    server.close()
  })

  const folderWith = async (file: Partial<RemoteFile>) => {
    const folder = await mkdtemp(join(tmpdir(), 'jay-voice-'))
    const remote = { name: 'model.bin', url, bytes: body.length, sha256, ...file }
    const catalogue = { ...REMOTE_FILES, 'whisper-tiny': [remote] } satisfies Record<VoiceFileId, RemoteFile[]>
    return { folder, files: await createVoiceFiles(folder, { mayDownload: () => true, catalogue }) }
  }

  it('installs a file, finds it again after a restart and removes it', async () => {
    const { folder, files } = await folderWith({})
    expect(await files.install('whisper-tiny', () => undefined)).toBe(true)
    expect(await readFile(files.path('whisper-tiny', 'model.bin'))).toEqual(body)
    const restarted = await createVoiceFiles(folder, { mayDownload: () => true })
    expect(restarted.installed()).toEqual(['whisper-tiny'])
    await restarted.remove('whisper-tiny')
    expect(await readdir(folder)).toEqual([])
  })

  it('refuses a file that is not what it should be, and leaves nothing behind', async () => {
    const { folder, files } = await folderWith({ sha256: 'f'.repeat(64) })
    await expect(files.install('whisper-tiny', () => undefined)).rejects.toThrow('damaged')
    expect(files.installed()).toEqual([])
    expect(await readdir(folder)).toEqual([])
  })

  it('can be cancelled', async () => {
    const { folder, files } = await folderWith({ url: `${url}/slow` })
    const done = files.install('whisper-tiny', () => undefined)
    setTimeout(files.cancel, 50)
    expect(await done).toBe(false)
    expect(await readdir(folder)).toEqual([])
  })

  it('pins every file, over HTTPS, and shows the right size', () => {
    for (const { id, bytes } of [...WHISPER_MODELS, ...PIPER_VOICES]) {
      const files = REMOTE_FILES[id]
      expect(files.some((file) => file.bytes === bytes)).toBe(true)
      for (const file of files) {
        expect(file.url).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\//)
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
      }
    }
  })
})

describe('speech process', () => {
  it('starts when needed, and starts again after a crash', async () => {
    let starts = 0
    let crash = (): void => undefined
    const engine = createSpeechEngine(() => {
      starts++
      let reply: (message: { id: number; output: unknown }) => void = () => undefined
      const process = {
        on: (event: string, listener: () => void) => {
          if (event === 'exit') crash = listener
          else reply = listener as typeof reply
        },
        kill: () => crash(),
        postMessage: ({ id, call }: { id: number; call: string }) => {
          if (call === 'detect') reply({ id, output: { wake: false, speech: true } })
        }
      }
      return process as unknown as EngineProcess
    })
    expect(starts).toBe(0)
    const input = { samples: new Float32Array(1), models: '' }
    expect(await engine.call('detect', input)).toEqual({ wake: false, speech: true })
    const lost = engine.call('speak', { text: 'x', folder: '', speed: 1 })
    crash()
    await expect(lost).rejects.toThrow('stopped')
    await engine.call('detect', input)
    expect(starts).toBe(2)
    engine.stop()
  })
})

describe('voice settings', () => {
  it('keeps the microphone closed until the user decides otherwise', () => {
    expect(DEFAULT_SETTINGS.voice.wake).toBe(false)
  })

  it('checks what comes from the interface', () => {
    const { voice } = parseSettingsPatch({ voice: { speed: 99, volume: -1, voice: '../../etc', wake: 'yes', language: 'xx' } })
    expect(voice).toEqual({ ...DEFAULT_SETTINGS.voice, speed: 1.8, volume: 0 })
    expect(() => parseSound(new Float32Array(LISTEN_RATE + 1))).toThrow()
    expect(() => parseSound([0])).toThrow()
    expect(() => parseSpeakRequest({ text: 'x', voice: '../cori' })).toThrow()
    expect(() => parseSpeakRequest({ text: 'x'.repeat(5000) })).toThrow()
  })

  it('still reads aloud for whoever switched that on in an older version', async () => {
    const { writeFile } = await import('node:fs/promises')
    const path = join(await mkdtemp(join(tmpdir(), 'jay-settings-')), 'settings.json')
    await writeFile(path, JSON.stringify({ speakReplies: true }))
    expect((await createSettingsStore(plainFile(path))).get().voice).toMatchObject({ replies: 'always', voice: 'system' })
  })
})
