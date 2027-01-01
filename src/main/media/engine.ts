import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { partsOf, sizeOf, VIDEO_FPS, type MediaProgress, type MediaRequest, type PackId } from '@shared/media'
import { cancelled, launch, WorkError, type Launch } from '../engineering/launch'
import { MediaError } from './error'
import { labelPng } from './png'
import { frameAsWebp, joinFrames, readWebm, writeWebm, type Frames } from './webm'

/** Long enough for a slow computer. The user can stop it at any time. */
const MOST_SECONDS = 48 * 60 * 60
const PICTURE_STEPS = 4
const VIDEO_STEPS = 3
const FULL_STEPS = 30
/** What share of a part the steps take. The rest is loading, reading the words and writing pictures. */
const STEPS_SHARE = 0.85
/** With only three steps, writing the pictures of a video takes about as long as the steps. */
const FEW_STEPS_SHARE = 0.5
const START_SHARE = 0.05
const TAIL = 6000

/** What the makers of Wan recommend to avoid. Without it the full model tends to still pictures and odd hands. */
const AVOID =
  '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走'

export interface Made {
  bytes: Uint8Array
  /** The first picture of a video, as WebP. */
  first: Uint8Array | null
  width: number
  height: number
}

export interface MediaEngine {
  /** The graphics cards the program can use. */
  graphics: () => Promise<string[]>
  /** `words` was checked and cleaned. `start` is the picture a video begins with. */
  make: (request: MediaRequest, words: string, seed: number, start: Uint8Array | null, onProgress: (progress: Pick<MediaProgress, 'part' | 'parts' | 'done' | 'doing'>) => void, signal: AbortSignal) => Promise<Made>
}

interface Options {
  path: (pack: PackId, name: string) => string
  /** Where each job gets its own empty folder. */
  temporary: string
  run?: (job: Launch) => Promise<number | null>
  platform?: string
}

/** The lines are `name<tab>description`. The processor is one of them, and no graphics card. */
export const readDevices = (output: string): string[] =>
  output.split(/\r?\n/).flatMap((line) => {
    const [name = '', about = ''] = line.split('\t')
    return about && /^[\w-]+\d*$/.test(name) && !/^(?:cpu|blas|accelerate)/i.test(name) && !/llvmpipe|software rasterizer|swiftshader/i.test(about) ? [about.trim().slice(0, 100)] : []
  })

/** Follows one run by what it prints. The bar of the steps is made of `=`, the one of loading of `#`. */
export function createFollower(steps: number, report: (done: number, doing: MediaProgress['doing']) => void, share = STEPS_SHARE): (text: string) => void {
  let rest = ''
  let reached = 0
  return (text) => {
    const lines = (rest + text).split(/[\r\n]/)
    rest = lines.pop() ?? ''
    for (const line of [...lines, rest]) {
      const bar = /^\s*\|=*>?\s*\|\s*(\d+)\/(\d+) - /.exec(line)
      if (!bar || Number(bar[2]) !== steps) continue
      const step = Number(bar[1])
      // The same line comes again, longer, with the next piece of text.
      if (step <= reached) continue
      reached = step
      report(START_SHARE + (share * step) / steps, step >= steps ? 'finishing' : 'drawing')
    }
  }
}

function explain(output: string): string {
  if (/out of memory|ErrorOutOfDeviceMemory|failed to allocate|alloc(?:ation)? failed|insufficient memory|bad_alloc|not enough memory/i.test(output)) {
    return 'There wasn’t enough memory for this. Close other programs, or pick a lower quality or a shorter video.'
  }
  return 'The program ended without a result. It may have run out of memory. Try a lower quality.'
}

export function createMediaEngine({ path, temporary, run = launch, platform = process.platform }: Options): MediaEngine {
  /** Null until the program was asked. */
  let hasGraphics: boolean | null = null
  const program = (): string => path('engine', platform === 'win32' ? 'sd-cli.exe' : 'sd-cli')
  const broken = platform === 'win32'
    ? 'The program couldn’t be started. It needs Microsoft’s free Visual C++ Redistributable (x64), and Windows’ protection must not have removed it.'
    : 'The program couldn’t be started. Remove it under Downloads and get it again.'

  async function inFolder<T>(use: (folder: string) => Promise<T>): Promise<T> {
    await mkdir(temporary, { recursive: true })
    const folder = await mkdtemp(join(temporary, 'media-'))
    try {
      await mkdir(join(folder, 'home'))
      return await use(folder)
    } catch (error) {
      // A reason for the user, in the words of the part that starts programs.
      if (error instanceof WorkError && !error.where.cancelled) throw new MediaError(error.message)
      throw error
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
    }
  }

  async function start(folder: string, args: string[], out: string, follow: (text: string) => void, signal: AbortSignal): Promise<Uint8Array> {
    let tail = ''
    const code = await run({
      command: program(), args, folder, seconds: MOST_SECONDS, broken, signal,
      onOutput: (text) => {
        tail = (tail + text).slice(-TAIL)
        follow(text)
      }
    })
    const bytes = await readFile(join(folder, out)).catch(() => null)
    if (code === 0 && bytes && bytes.length > 0) return bytes
    console.warn(`[jay] media program ended with ${String(code)}`)
    // Windows says so when one of its libraries is missing.
    if (code === 0xc0000135 || code === -1073741515) throw new MediaError(broken)
    throw new MediaError(explain(tail))
  }

  return {
    graphics: () =>
      inFolder(async (folder) => {
        let output = ''
        await run({ command: program(), args: ['--list-devices'], folder, seconds: 30, broken, onOutput: (text) => (output = (output + text).slice(-TAIL)) })
        const cards = readDevices(output)
        hasGraphics = cards.length > 0
        return cards
      }),

    make: (request, words, seed, first, onProgress, signal) =>
      inFolder(async (folder) => {
        const { width, height } = sizeOf(request.kind, request.level, request.shape)
        await writeFile(join(folder, 'words.txt'), words)
        // Names from fixed lists and numbers only. What the user wrote is in a file.
        const common = ['--prompt-file', 'words.txt', '-W', String(width), '-H', String(height), '--disable-image-metadata', '--vae-tiling', '--vae-tile-size', '512x512', '--vae-tile-overlap', '0.25']
        const label = `Made with AI by JAY (${request.kind === 'picture' ? 'FLUX.2 klein 4B' : request.level === 'finest' ? 'Wan2.2 5B' : 'FastWan2.2 5B'})`

        if (request.kind === 'picture') {
          onProgress({ part: 1, parts: 1, done: 0, doing: 'starting' })
          const follow = createFollower(PICTURE_STEPS, (done, doing) => onProgress({ part: 1, parts: 1, done, doing }))
          const args = ['--diffusion-model', path('picture', 'model.gguf'), '--llm', path('picture', 'words.gguf'), '--vae', path('picture', 'decoder.safetensors'), ...common, '--cfg-scale', '1', '--steps', String(PICTURE_STEPS), '--sampling-method', 'euler', '-s', String(seed), '-o', 'out.png']
          return { bytes: labelPng(await start(folder, args, 'out.png', follow, signal), { width, height }, label), first: null, width, height }
        }

        const isFull = request.level === 'finest'
        const steps = isFull ? FULL_STEPS : VIDEO_STEPS
        // The large decoder needs many minutes for each second of video when the processor does the work.
        const isSmall = request.level === 'quick' || hasGraphics === false
        const counts = partsOf(request.seconds)
        const made: Frames[] = []
        let from: { name: string; bytes: Uint8Array } | null = first && { name: 'start.png', bytes: first }
        if (isFull) await writeFile(join(folder, 'avoid.txt'), AVOID)
        for (const [index, count] of counts.entries()) {
          if (signal.aborted) throw cancelled()
          const report = (done: number, doing: MediaProgress['doing']): void => onProgress({ part: index + 1, parts: counts.length, done: (index + done) / counts.length, doing })
          report(0, 'starting')
          if (from) await writeFile(join(folder, from.name), from.bytes)
          await rm(join(folder, 'out.webm'), { force: true })
          const args = [
            '-M', 'vid_gen',
            '--diffusion-model', path(isFull ? 'full' : 'video', 'model.gguf'), '--t5xxl', path('video', 'words.gguf'),
            ...(isSmall ? ['--tae', path('video', 'small.safetensors')] : ['--vae', path('video', 'decoder.safetensors')]),
            ...common,
            ...(isFull ? ['--negative-prompt-file', 'avoid.txt', '--cfg-scale', '5', '--steps', String(FULL_STEPS), '--sampling-method', 'euler', '--flow-shift', '5'] : ['--cfg-scale', '1', '--steps', String(VIDEO_STEPS), '--sampling-method', 'lcm', '--sigmas', '1,0.757,0.522,0']),
            ...(from ? ['-i', from.name] : []),
            '--video-frames', String(count), '--fps', String(VIDEO_FPS), '-s', String(seed + index), '-o', 'out.webm'
          ]
          const part = readWebm(await start(folder, args, 'out.webm', createFollower(steps, report, isFull || isSmall ? STEPS_SHARE : FEW_STEPS_SHARE), signal))
          if (part.width !== width || part.height !== height || part.frames.length !== count) throw new MediaError('The video came out damaged. Try again.')
          made.push(part)
          const last = part.frames.at(-1)
          from = last ? { name: 'start.webp', bytes: frameAsWebp(last) } : null
        }
        const whole = joinFrames(made)
        const [poster] = whole.frames
        return { bytes: writeWebm(whole, VIDEO_FPS, label), first: poster ? frameAsWebp(poster) : null, width, height }
      })
  }
}
