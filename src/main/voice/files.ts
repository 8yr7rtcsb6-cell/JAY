import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { LOCAL_ONLY } from '@shared/endpoint'
import { isPiperVoice, VOICE_FILE_IDS, type VoiceDownload, type VoiceFileId } from '@shared/voice'
import { prepareVoice } from './piper'

const REPORT_EVERY_MS = 200

export interface RemoteFile {
  /** What the file is called on disk. */
  name: string
  url: string
  bytes: number
  sha256: string
}

const WHISPER =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1'
const PIPER =
  'https://huggingface.co/rhasspy/piper-voices/resolve/6f75de497640247e030d7607ac2a5fe335b6f8e9/en'

const whisper = (size: string, bytes: number, sha256: string): RemoteFile[] => [
  { name: 'model.bin', url: `${WHISPER}/ggml-${size}-q5_1.bin`, bytes, sha256 }
]

function piper(region: string, name: string, model: [number, string], config: [number, string]): RemoteFile[] {
  const url = `${PIPER}/${region}/${name}/medium/${region}-${name}-medium.onnx`
  return [
    { name: 'voice.json', url: `${url}.json`, bytes: config[0], sha256: config[1] },
    { name: 'model.onnx', url, bytes: model[0], sha256: model[1] }
  ]
}

/** Fixed versions with checksums, so nobody can swap a file after JAY was released. */
export const REMOTE_FILES: Record<VoiceFileId, RemoteFile[]> = {
  'whisper-tiny': whisper('tiny', 32_152_673, '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7'),
  'whisper-base': whisper('base', 59_707_625, '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898'),
  'whisper-small': whisper('small', 190_085_487, 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'),
  cori: piper('en_GB', 'cori', [
    63_221_984, '2e0a55e140de672aa19b182602b407607bd2e6c35fc6020c0b1516053c02e995'
  ], [
    6_354, '7204f5ead17759278419129290e51ebb414f09f7ac6cd0e567532592956bbbac'
  ]),
  alba: piper('en_GB', 'alba', [
    63_221_984, '1f9da809b6da1ef4190bb5dd6cce4f4af803274539e9cf9e0693085150bac3d7'
  ], [
    6_295, 'ed4b1f015a8aae5eb26d4bdeed7b712c660f5698a0dd954aa6df9c8be60b900b'
  ]),
  northern: piper('en_GB', 'northern_english_male', [
    63_221_984, '41199d55776c142c151e018cf77bea80ca5f01b7b834f81cd781df5b751bf2fb'
  ], [
    6_267, '0159d481609238e47e31114496d004b86d7b49d1f95a81adfb6e5ff758d99013'
  ]),
  kristin: piper('en_US', 'kristin', [
    63_531_379, '5849957f929cbf720c258f8458692d6103fff2f0e3d3b19c8259474bb06a18d4'
  ], [
    4_968, '5681426d4aead22195de70531eeeeddb46493cfaffc5764b2ea3db73428b651c'
  ]),
  joe: piper('en_US', 'joe', [
    63_221_984, 'abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2'
  ], [
    6_284, '9b91a652090ffa8a49e36569afa9acc8ead2b3a22a950e8e6ca11914f3e85d56'
  ]),
  john: piper('en_US', 'john', [
    63_531_379, '789c6c875726e627ddee93d51d8727859abe9c091c3d141591f4b83c2072e988'
  ], [
    4_965, 'af60f177b6b550f3d7a302720c0fb89e7f94a82b5dca464775ef63b1c69ba09a'
  ]),
  norman: piper('en_US', 'norman', [
    63_531_379, 'b9739443232a80a59c7d18810dd856899bf16a7964725f5ab81ea49b1351cb71'
  ], [
    4_968, '6c2db7f558a4a8deb9fe822583c1c5105f6c4e834dd0f9de8ad17a888ee9fe1d'
  ])
}

export interface VoiceFiles {
  installed: () => VoiceFileId[]
  path: (id: VoiceFileId, name: string) => string
  /** Resolves to false when the user cancelled. */
  install: (id: VoiceFileId, report: (progress: VoiceDownload) => void) => Promise<boolean>
  cancel: () => void
  remove: (id: VoiceFileId) => Promise<void>
}

/** Downloads speech models and voices, one at a time. Each one is a folder of its own. */
export async function createVoiceFiles(
  folder: string,
  { mayDownload, catalogue = REMOTE_FILES }: { mayDownload: () => boolean; catalogue?: Record<VoiceFileId, RemoteFile[]> }
): Promise<VoiceFiles> {
  await mkdir(folder, { recursive: true })
  const present = new Set<VoiceFileId>()
  for (const name of await readdir(folder)) {
    const id = VOICE_FILE_IDS.find((entry) => entry === name)
    if (id) present.add(id)
    // Left behind when JAY was closed during a download.
    else if (name.endsWith('.part')) await rm(join(folder, name), { recursive: true, force: true })
  }
  let running: AbortController | null = null

  async function download(file: RemoteFile, target: string, signal: AbortSignal, onBytes: (count: number) => void): Promise<void> {
    const response = await fetch(file.url, { signal })
    if (!response.ok || !response.body) {
      throw new Error(`The download site answered with HTTP ${response.status}. Try again later.`)
    }
    const hash = createHash('sha256')
    const check = new Transform({
      transform(chunk: Buffer, _, done) {
        hash.update(chunk)
        onBytes(chunk.length)
        done(null, chunk)
      }
    })
    await pipeline(response.body, check, createWriteStream(target), { signal })
    if (hash.digest('hex') !== file.sha256) {
      throw new Error('The download arrived damaged, so JAY deleted it. Try again.')
    }
  }

  return {
    installed: () => [...present],
    path: (id, name) => join(folder, id, name),
    async install(id, report) {
      if (present.has(id)) return true
      if (!mayDownload()) throw new Error(LOCAL_ONLY)
      if (running) throw new Error('Another download is still running.')
      const controller = new AbortController()
      running = controller
      const files = catalogue[id]
      const part = join(folder, `${id}.part`)
      const total = files.reduce((sum, { bytes }) => sum + bytes, 0)
      let completed = 0
      let reportedAt = 0
      try {
        await mkdir(part, { recursive: true })
        for (const file of files) {
          await download(file, join(part, file.name), controller.signal, (count) => {
            completed += count
            if (Date.now() - reportedAt < REPORT_EVERY_MS) return
            reportedAt = Date.now()
            report({ id, completed, total })
          })
        }
        if (isPiperVoice(id)) {
          const { metadata, tokens } = prepareVoice(await readFile(join(part, 'voice.json'), 'utf8'))
          await appendFile(join(part, 'model.onnx'), metadata)
          await writeFile(join(part, 'tokens.txt'), tokens)
        }
        await rename(part, join(folder, id))
        present.add(id)
        return true
      } catch (error) {
        await rm(part, { recursive: true, force: true })
        if (controller.signal.aborted) return false
        if (error instanceof TypeError) {
          throw new Error('JAY couldn’t reach the download site. Check your internet connection.', { cause: error })
        }
        throw error
      } finally {
        running = null
      }
    },
    cancel: () => running?.abort(),
    async remove(id) {
      present.delete(id)
      await rm(join(folder, id), { recursive: true, force: true })
    }
  }
}
