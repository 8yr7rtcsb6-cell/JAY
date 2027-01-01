import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { crc32, deflateRawSync } from 'node:zlib'
import { LOCAL_ONLY } from '../src/shared/endpoint'
import { allowsLevel, LEVEL_IDS, levelsOf, NO_MEDIA, partsOf, SHAPES, sizeOf, VIDEO_SECONDS, type MediaLimits, type MediaRequest, type MediaState } from '../src/shared/media'
import { LIMITS, PLAN_IDS } from '../src/shared/plans'
import { readMediaWish } from '../src/renderer/src/lib/mediaWords'
import type { Launch } from '../src/main/engineering/launch'
import { checkWords, plainPrompt } from '../src/main/media/allowed'
import { createFollower, createMediaEngine, readDevices } from '../src/main/media/engine'
import { MediaError } from '../src/main/media/error'
import { createMediaFiles, type MediaFiles } from '../src/main/media/files'
import { packsFor, unsupportedOn, type Pack } from '../src/main/media/packs'
import { parseMediaItem, parseMediaRequest } from '../src/main/media/parse'
import { labelPng } from '../src/main/media/png'
import { createMediaStore } from '../src/main/media/store'
import { createMediaStudio, type MediaStudio } from '../src/main/media/studio'
import { frameAsWebp, joinFrames, readWebm, writeWebm } from '../src/main/media/webm'
import { testSafe } from './safe'

const folders: string[] = []
const servers: Server[] = []
async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'jay-media-'))
  folders.push(path)
  return path
}
afterEach(async () => {
  for (const server of servers.splice(0)) server.close()
  for (const path of folders.splice(0)) await rm(path, { recursive: true, force: true })
})

/** The head of a VP8 key frame, and a number to tell them apart. */
function frame(width: number, height: number, mark: number, length = 30): Uint8Array {
  const out = new Uint8Array(length)
  out.set([0x10, 0, 0, 0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8, mark])
  return out
}
function png(width: number, height: number): Buffer {
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0, 0, 0, 0, 0])
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return Buffer.concat([head, Buffer.from('the rest')])
}
const ask = (change: Partial<MediaRequest> = {}): MediaRequest => ({ kind: 'picture', prompt: 'A red kite', shape: 'wide', level: 'quick', seconds: 0, from: null, seed: 5, ...change })

describe('what plans allow', () => {
  it('starts with Maker, and each plan makes longer and better videos than the one before', () => {
    expect(LIMITS.community.media).toEqual(NO_MEDIA)
    const paid = PLAN_IDS.slice(1).map((plan) => LIMITS[plan].media)
    for (const [index, limits] of paid.entries()) {
      const before = paid[index - 1]
      if (!before) continue
      expect(limits.videoSeconds).toBeGreaterThan(before.videoSeconds)
      for (const kind of ['picture', 'video'] as const) expect(LEVEL_IDS.indexOf(limits[kind] ?? 'quick')).toBeGreaterThan(LEVEL_IDS.indexOf(before[kind] ?? 'quick'))
    }
  })

  it('has only sizes the models can make', () => {
    for (const kind of ['picture', 'video'] as const)
      for (const { id } of levelsOf(kind))
        for (const shape of SHAPES) {
          const { width, height } = sizeOf(kind, id, shape.id)
          expect([width % 16, height % 16, shape.id === 'wide' ? width > height : shape.id === 'tall' ? height > width : width === height]).toEqual([0, 0, true])
        }
    for (const seconds of VIDEO_SECONDS) for (const count of partsOf(seconds)) expect((count - 1) % 4).toBe(0)
    expect(partsOf(15)).toEqual([121, 121, 121])
    expect([allowsLevel(null, 'quick'), allowsLevel('standard', 'large'), allowsLevel('large', 'quick')]).toEqual([false, false, true])
  })
})

describe('words', () => {
  it('refuses sexual and cruel pictures, also when they are spelled oddly', () => {
    for (const text of ['a naked person', 'NUDE portrait', 'n u d e woman', 'n.u.d.e', 'sexy robot', 'someone without clothes', 'nu\u200bde', 'núde', 'hentai girl', 'a gory scene']) expect(() => checkWords(text), text).toThrow(MediaError)
  })

  it('lets ordinary things through', () => {
    for (const text of ['a naked mole-rat', 'stars you see with the naked eye', 'grilled chicken breast', 'a brass sextant', 'the county of Essex', 'a cocktail by the sea', 'a robot arm', 'unisex jacket']) expect(() => checkWords(text), text).not.toThrow()
  })

  it('takes out what the program would read as an order to load a file', () => {
    expect(plainPrompt('a cat <lora:/etc/x:1>\nin\u0000 the sun')).toBe('a cat lora:/etc/x:1 in the sun')
  })

  it('hears a wish for a picture or video, and nothing else', () => {
    expect(readMediaWish('Hey JAY, can you please make a picture of a Robot in Paris?')).toEqual({ kind: 'picture', prompt: 'a Robot in Paris', seconds: null })
    expect(readMediaWish('generate a 5 second video of waves at night')).toEqual({ kind: 'video', prompt: 'waves at night', seconds: 5 })
    expect(readMediaWish('create a video that lasts 10 seconds of a train')).toEqual({ kind: 'video', prompt: 'a train', seconds: 10 })
    expect(readMediaWish('draw me an oil painting of a fox')).toEqual({ kind: 'picture', prompt: 'oil painting of a fox', seconds: null })
    for (const text of ['take a picture', 'create a sphere', 'how do I make a picture of my house look better', 'make the video longer', 'what is in this picture of a cat', 'create a box of steel']) expect(readMediaWish(text), text).toBeNull()
  })
})

describe('the file of a video', () => {
  it('joins parts, leaves the doubled picture out and keeps every other one as it was', () => {
    const part = (marks: number[]): Buffer => writeWebm({ width: 832, height: 480, frames: marks.map((mark) => frame(832, 480, mark, 20_000)) }, 24, 'x')
    const whole = joinFrames([readWebm(part([1, 2, 3])), readWebm(part([3, 4, 5]))])
    const again = readWebm(writeWebm(whole, 24, 'Made with AI by JAY'))
    expect([again.width, again.height, again.frames.map((entry) => entry[10])]).toEqual([832, 480, [1, 2, 3, 4, 5]])
    expect(Uint8Array.from(again.frames[3] ?? [])).toEqual(frame(832, 480, 4, 20_000))
  })

  it('refuses what isn’t a whole video', () => {
    const good = writeWebm({ width: 64, height: 64, frames: [frame(64, 64, 1)] }, 24, 'x')
    for (const bytes of [Buffer.from('nonsense'), Buffer.alloc(0), good.subarray(0, good.length - 5)]) expect(() => readWebm(bytes)).toThrow(MediaError)
    expect(() => joinFrames([readWebm(good), { width: 32, height: 32, frames: [frame(32, 32, 1)] }])).toThrow(MediaError)
  })

  it('turns one picture of it into a WebP file of even length', () => {
    const webp = frameAsWebp(frame(64, 64, 1, 31))
    expect([webp.toString('latin1', 0, 4), webp.toString('latin1', 8, 16), webp.readUInt32LE(4), webp.readUInt32LE(16), webp.length]).toEqual(['RIFF', 'WEBPVP8 ', webp.length - 8, 31, 52])
  })

  it('says in a picture that AI made it', () => {
    const marked = labelPng(png(64, 32), { width: 64, height: 32 }, 'Made with AI by JAY')
    const length = marked.readUInt32BE(33)
    expect(marked.toString('latin1', 37, 41 + length)).toBe('tEXtComment\0Made with AI by JAY')
    expect(marked.readUInt32BE(41 + length)).toBe(crc32(marked.subarray(37, 41 + length)))
    expect(() => labelPng(png(64, 32), { width: 64, height: 64 }, 'x')).toThrow(MediaError)
    expect(() => labelPng(Buffer.from('no'), { width: 64, height: 64 }, 'x')).toThrow(MediaError)
  })
})

describe('the program', () => {
  it('knows where it runs', () => {
    expect([unsupportedOn('darwin', 'arm64', '25.1.0'), unsupportedOn('win32', 'x64', '10'), unsupportedOn('linux', 'x64', '6')]).toEqual([null, null, null])
    expect(unsupportedOn('darwin', 'arm64', '24.6.0')).toMatch(/macOS 26/)
    expect(unsupportedOn('linux', 'arm64', '6')).not.toBeNull()
  })

  it('has every download fixed to one version, with its size and checksum', () => {
    for (const [platform, arch] of [['darwin', 'arm64'], ['win32', 'x64'], ['linux', 'x64']] as const)
      for (const { files } of Object.values(packsFor(platform, arch)))
        for (const { url, bytes, sha256 } of files) {
          expect(url).toMatch(/^https:\/\/(?:huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/|github\.com\/leejet\/stable-diffusion\.cpp\/releases\/download\/master-\d+-[0-9a-f]+\/|raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[0-9a-f]{40}\/)/)
          expect([sha256.length, bytes > 1e6]).toEqual([64, true])
        }
  })

  it('tells graphics cards from the processor', () => {
    expect(readDevices('CPU\tAMD Ryzen\nVulkan0\tNVIDIA GeForce RTX 4070\nVulkan1\tllvmpipe (LLVM 20)\n[I] something else\n')).toEqual(['NVIDIA GeForce RTX 4070'])
  })

  it('follows the steps, and not the bar of loading', () => {
    const seen: [number, string][] = []
    const follow = createFollower(4, (done, doing) => seen.push([Math.round(done * 100), doing]))
    follow('  |####      | 1/298 - 3GB/s\r  |=====>   | 1/4 - 1.')
    follow('2s/it - ETA 05:03\r  |=========| 4/4 - 1.2s/it\r')
    expect(seen).toEqual([[26, 'drawing'], [90, 'finishing']])
  })

  const engineWith = async (run: (job: Launch) => Promise<number | null>): Promise<{ engine: ReturnType<typeof createMediaEngine>; temporary: string }> => {
    const temporary = join(await folder(), 'jobs')
    return { engine: createMediaEngine({ path: (pack, name) => `/models/${pack}/${name}`, temporary, run, platform: 'linux' }), temporary }
  }
  const quiet = new AbortController().signal

  it('gets the words in a file, never on the command line, and leaves nothing behind', async () => {
    let words = ''
    const { engine, temporary } = await engineWith(async ({ args, folder: place, command }) => {
      words = await readFile(join(place, 'words.txt'), 'utf8')
      expect(args.join(' ')).not.toContain('kite')
      expect([command, args[args.indexOf('-s') + 1]]).toEqual(['/models/engine/sd-cli', '5'])
      await writeFile(join(place, 'out.png'), png(768, 448))
      return 0
    })
    const made = await engine.make(ask(), 'A red kite', 5, null, () => undefined, quiet)
    expect([words, made.width, made.first]).toEqual(['A red kite', 768, null])
    expect(await readdir(temporary)).toEqual([])
  })

  it('makes a long video in parts, each going on from the last picture of the one before', async () => {
    const starts: (number | string | null)[] = []
    const { engine } = await engineWith(async ({ args, folder: place }) => {
      const from = args.includes('-i') ? (args[args.indexOf('-i') + 1] ?? '') : null
      const bytes = from ? await readFile(join(place, from)) : null
      starts.push(from === 'start.webp' ? (bytes?.[30] ?? null) : (bytes?.toString() ?? null))
      const number = starts.length * 10
      const count = Number(args[args.indexOf('--video-frames') + 1])
      const frames = Array.from({ length: count }, (_, index) => frame(832, 480, index === count - 1 ? number + 1 : number))
      await writeFile(join(place, 'out.webm'), writeWebm({ width: 832, height: 480, frames }, 24, 'x'))
      return 0
    })
    const progress: number[] = []
    const made = await engine.make(ask({ kind: 'video', level: 'standard', seconds: 15 }), 'waves', 1, Buffer.from('own picture'), ({ done }) => progress.push(done), quiet)
    expect(starts).toEqual(['own picture', 11, 21])
    expect(readWebm(made.bytes).frames).toHaveLength(15 * 24 + 1)
    expect(progress).toEqual([0, 1 / 3, 2 / 3])
    expect(made.first?.[30]).toBe(10)
  })

  it('explains why nothing came out', async () => {
    const { engine } = await engineWith(async ({ onOutput }) => {
      onOutput?.('[E] ggml_vulkan: Device memory allocation failed: ErrorOutOfDeviceMemory')
      return 1
    })
    await expect(engine.make(ask(), 'x', 1, null, () => undefined, quiet)).rejects.toThrow(/enough memory/)
  })
})

describe('downloads', () => {
  const body = Buffer.from('0123456789'.repeat(1000))
  const sha256 = createHash('sha256').update(body).digest('hex')
  async function serve(answer: (range: string | undefined) => { status: number; bytes: Buffer; cut?: boolean }): Promise<{ url: string; ranges: (string | undefined)[] }> {
    const ranges: (string | undefined)[] = []
    const server = createServer((request, response) => {
      ranges.push(request.headers.range)
      const { status, bytes, cut } = answer(request.headers.range)
      response.writeHead(status, { 'content-length': bytes.length })
      if (cut) response.write(bytes.subarray(0, 4000), () => setTimeout(() => response.destroy(), 50))
      else response.end(bytes)
    })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    return { url: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/file`, ranges }
  }
  const pack = (url: string, change: Partial<Pack['files'][number]> = {}): Pack => ({ version: '1', files: [{ name: 'model.gguf', url, bytes: body.length, sha256, ...change }] })
  const open = (place: string, packs: Parameters<typeof createMediaFiles>[1]['packs'], mayDownload = true, free = 1e12): Promise<MediaFiles> => createMediaFiles(place, { packs, mayDownload: () => mayDownload, free: async () => free })

  it('goes on where it stopped, also after a restart', async () => {
    const place = await folder()
    const { url, ranges } = await serve((range) => {
      const from = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0)
      return { status: range ? 206 : 200, bytes: body.subarray(from), cut: !range }
    })
    const first = await open(place, { picture: pack(url) })
    await expect(first.install('picture', () => undefined)).rejects.toThrow(/interrupted/)
    const second = await open(place, { picture: pack(url) })
    expect(second.installed()).toEqual([])
    expect(await second.install('picture', () => undefined)).toBe(true)
    expect(ranges[1]).toMatch(/^bytes=[1-9]\d*-$/)
    expect(await readFile(second.path('picture', 'model.gguf'))).toEqual(body)
    expect((await open(place, { picture: pack(url) })).installed()).toEqual(['picture'])
  })

  it('starts over when the server can’t go on', async () => {
    const place = await folder()
    await mkdir(join(place, 'picture-1.part'))
    await writeFile(join(place, 'picture-1.part', 'model.gguf'), 'half')
    const { url } = await serve(() => ({ status: 200, bytes: body }))
    const files = await open(place, { picture: pack(url) })
    expect(await files.install('picture', () => undefined)).toBe(true)
    expect(await readFile(files.path('picture', 'model.gguf'))).toEqual(body)
  })

  it('throws away what isn’t the file it should be', async () => {
    const place = await folder()
    const { url } = await serve(() => ({ status: 200, bytes: body }))
    const files = await open(place, { picture: pack(url, { sha256: 'a'.repeat(64) }) })
    await expect(files.install('picture', () => undefined)).rejects.toThrow(/damaged/)
    expect([files.installed(), await readdir(join(place, 'picture-1.part'))]).toEqual([[], []])
  })

  it('asks nobody in local-only mode, and needs room on the disk', async () => {
    const { url, ranges } = await serve(() => ({ status: 200, bytes: body }))
    await expect((await open(await folder(), { picture: pack(url) }, false)).install('picture', () => undefined)).rejects.toThrow(LOCAL_ONLY)
    await expect((await open(await folder(), { picture: pack(url) }, true, 1e6)).install('picture', () => undefined)).rejects.toThrow(/room on the disk/)
    expect(ranges).toEqual([])
  })

  it('unpacks the program without its web server, and nothing outside its folder', async () => {
    const entries = Object.entries({ 'sd-cli': 'program', 'sd-server': 'no', '../escape': 'no', 'libggml.so': 'library' })
    const local: Buffer[] = []
    const central: Buffer[] = []
    let at = 0
    for (const [name, text] of entries) {
      const packed = deflateRawSync(text)
      const head = Buffer.alloc(30)
      head.writeUInt32LE(0x04034b50)
      head.writeUInt16LE(name.length, 26)
      const entry = Buffer.alloc(46)
      entry.writeUInt32LE(0x02014b50)
      entry.writeUInt16LE(8, 10)
      entry.writeUInt32LE(packed.length, 20)
      entry.writeUInt32LE(text.length, 24)
      entry.writeUInt16LE(name.length, 28)
      entry.writeUInt32LE(at, 42)
      local.push(head, Buffer.from(name), packed)
      central.push(entry, Buffer.from(name))
      at += 30 + name.length + packed.length
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(at, 16)
    const archive = Buffer.concat([...local, ...central, end])
    const { url } = await serve(() => ({ status: 200, bytes: archive }))
    const place = await folder()
    const files = await open(place, { engine: { version: '1', archive: true, files: [{ name: 'engine.zip', url, bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex') }] } })
    await files.install('engine', () => undefined)
    expect((await readdir(join(place, 'engine-1'))).sort()).toEqual(['libggml.so', 'sd-cli'])
    expect(existsSync(join(place, 'escape'))).toBe(false)
  })
})

describe('the studio', () => {
  const MAKER: MediaLimits = { picture: 'standard', video: 'standard', videoSeconds: 5 }
  async function studio({ limits = MAKER, make }: { limits?: MediaLimits; make?: (signal: AbortSignal) => Promise<void> } = {}): Promise<{ studio: MediaStudio; root: string; states: MediaState[]; started: number[]; awake: () => number }> {
    const root = await folder()
    const states: MediaState[] = []
    const started: number[] = []
    let awake = 0
    const files = { installed: () => ['engine', 'picture', 'video'], sizes: () => ({ engine: 1, picture: 1, video: 1, full: 1 }), current: () => null } as unknown as MediaFiles
    return {
      root, states, started, awake: () => awake,
      studio: createMediaStudio({
        engine: {
          graphics: async () => [],
          make: async (_, words, seed, _start, _progress, signal) => {
            started.push(seed)
            await make?.(signal)
            return { bytes: Buffer.from(`picture of ${words}`), first: null, width: 768, height: 448 }
          }
        },
        files, store: await createMediaStore(join(root, 'media'), testSafe(root)), unsupported: null, memoryGb: 16,
        requirePlan: () => { if (!limits.picture) throw new Error('plan') },
        limits: () => limits, beyond: (what) => new Error(`${what} belong to a larger plan`), shrink: () => Buffer.from('small'),
        saveFile: async () => true, stayAwake: () => { awake++; return () => void awake-- }, emit: (state) => states.push(state), now: () => 1000
      })
    }
  }

  it('keeps what it made sealed, and finds it again', async () => {
    const { studio: desk, root, awake } = await studio()
    const item = await desk.make(ask({ prompt: 'A secret kite' }))
    expect(item).toMatchObject({ prompt: 'A secret kite', seed: 5, width: 768 })
    expect(Buffer.from(await desk.content(item.id)).toString()).toBe('picture of A secret kite')
    for (const name of await readdir(join(root, 'media'), { recursive: true })) {
      const bytes = await readFile(join(root, 'media', name)).catch(() => Buffer.alloc(0))
      expect(bytes.includes('secret kite'), name).toBe(false)
    }
    const again = await createMediaStore(join(root, 'media'), testSafe(root))
    expect(again.list()).toEqual([item])
    await desk.remove(item.id)
    expect([await readdir(join(root, 'media')), awake()]).toEqual([['index.json'], 0])
  })

  it('checks the plan, the words and the downloads itself, before anything starts', async () => {
    const { studio: desk, started } = await studio()
    await expect(desk.make(ask({ level: 'large' }))).rejects.toThrow(/larger plan/)
    await expect(desk.make(ask({ kind: 'video', level: 'standard', seconds: 10 }))).rejects.toThrow('Videos longer than 5 seconds belong to a larger plan')
    await expect(desk.make(ask({ prompt: 'nude' }))).rejects.toThrow(/sexual/)
    await expect((await studio({ limits: NO_MEDIA })).studio.make(ask())).rejects.toThrow('plan')
    await expect((await studio({ limits: LIMITS.enterprise.media })).studio.make(ask({ kind: 'video', level: 'finest', seconds: 30 }))).rejects.toThrow(/download/)
    expect(started).toEqual([])
  })

  it('makes one at a time, and keeps nothing of what was stopped', async () => {
    const { studio: desk, awake, states } = await studio({ make: (signal) => new Promise((done) => signal.addEventListener('abort', () => done())) })
    const first = desk.make(ask())
    await expect(desk.make(ask())).rejects.toThrow(/still making/)
    expect(awake()).toBe(1)
    desk.cancel()
    await expect(first).rejects.toThrow('Stopped.')
    expect([awake(), states.at(-1)?.progress, states.at(-1)?.items]).toEqual([0, null, []])
  })
})

describe('what the window asks', () => {
  it('takes only what it knows', () => {
    expect(parseMediaRequest({ ...ask(), extra: 1, seconds: 99, from: 'x' })).toEqual(ask())
    for (const change of [{ kind: 'sound' }, { prompt: ' ' }, { prompt: 'x'.repeat(1501) }, { shape: '../x' }, { level: 'huge' }, { seed: -1 }, { kind: 'video', seconds: 31 }, { kind: 'video', seconds: 5, from: '../../x' }]) expect(() => parseMediaRequest({ ...ask(), ...change })).toThrow()
    expect(parseMediaItem({ id: 'x' })).toBeNull()
  })
})
