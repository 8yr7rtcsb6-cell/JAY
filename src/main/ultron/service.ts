import { statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, dialog, type BrowserWindow } from 'electron'
import { RELEASE } from '@shared/about'
import { IPC } from '@shared/ipc'
import type { UltronEvent } from '@shared/ultron'
import { createGuard, type Guard } from '../../../launcher/guard.cjs'
import { PROGRAM } from '../services/resources'
import { updates } from '../update/source'
import { createJsonFile } from '../services/jsonFile'
import type { Seal } from '../security/seal'
import { createBench } from './bench'
import { createCheckpoints } from './checkpoint'
import { createUltronDesk, type Helpers, type UltronDesk } from './desk'
import type { Situation } from './health'
import { createHealth } from './health'
import { listenToProcess, listenToWindow } from './listen'
import { createRecorder, type Recorder } from './recorder'
import { createSource } from './source'
import { createTrace } from './trace'

/** A window that stays up this long works. */
const HEALTHY_MS = 20_000
const CRASHES_MS = 60_000
/** The window comes back by itself this often in a minute. After that the user decides. */
const MOST_CRASHES = 3
/** A window that isn't there after this long probably won't come. */
const NEVER_MS = 60_000
/** The window saves within this time, or JAY goes on without it. */
const HANGING_MS = 15_000
/** Asked for every few seconds, so they say nothing about what the user did. */
const ROUTINE = new Set<string>([IPC.telemetryRead, IPC.providerStatus, IPC.ultronState, IPC.ultronReady, IPC.ultronNote, IPC.librarySave, IPC.librarySession, IPC.forgeStatuses, IPC.forgePicture, IPC.screenGlance])

interface Around {
  getWindow: () => BrowserWindow | null
  approve: (question: { title: string; detail: string; yes: string }) => Promise<boolean>
  /** Lets the window save what it has. */
  flush: () => Promise<void>
  /** Loads the window again. */
  reload: () => void
}

export interface Ultron {
  guard: Guard
  recorder: Recorder
  /** Opens the history. Until then errors wait in memory. */
  open: (seal: Seal) => Promise<UltronDesk>
  watch: (window: BrowserWindow) => void
  /** The page came up and answers. */
  ready: () => void
  onCall: (channel: string) => void
  onFault: (channel: string, error: unknown) => void
  serve: (helpers: Helpers | null) => void
  /** Saves what is open and starts JAY again. */
  restart: () => Promise<void>
  /** Where to write whether the window came up, when ULTRON only tries this build. */
  checking: string | null
}

/** Everything of ULTRON that lives as long as JAY does, whoever is signed in. */
export function createUltron({ getWindow, approve, flush, reload }: Around): Ultron {
  const data = app.getPath('userData')
  const root = PROGRAM
  const folder = join(data, 'ultron')
  const checking = app.commandLine.getSwitchValue('ultron-check') || null
  const developing = Boolean(process.env['ELECTRON_RENDERER_URL']) && !app.isPackaged
  const guard = createGuard({ folder, root, canRestore: !app.isPackaged && !developing && !checking })
  const health = createHealth(() => {
    const metrics = app.getAppMetrics()
    return { cpu: metrics.reduce((sum, { cpu }) => sum + cpu.percentCPUUsage, 0), bytes: metrics.reduce((sum, { memory }) => sum + memory.workingSetSize * 1024, 0) }
  })
  const recorder = createRecorder({ trace: createTrace(root), vital: health.latest, build: `${RELEASE.version} (${guard.buildNow()?.slice(0, 8) ?? 'unknown'})` })
  let desk: UltronDesk | null = null
  let helpers: Helpers | null = null
  let isReady = false
  let settling: NodeJS.Timeout | undefined
  let state: Situation['window'] = 'good'
  let crashes: number[] = []
  let asking = false

  const restart = async (): Promise<void> => {
    await Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, 3000))])
    await recorder.settled()
    app.relaunch()
    app.quit()
  }
  const answerCheck = async (ok: boolean, message = ''): Promise<void> => {
    if (checking) await writeFile(checking, JSON.stringify({ ok, message })).catch(() => undefined)
    app.exit(ok ? 0 : 1)
  }
  /** One question at a time, about something that broke. The first button is the safe one. */
  const choose = async (message: string, detail: string, buttons: readonly { label: string; run: () => void }[]): Promise<void> => {
    if (asking) return
    asking = true
    const { response } = await dialog.showMessageBox({ type: 'warning', title: 'JAY', message, detail, buttons: buttons.map(({ label }) => label), defaultId: 0, cancelId: 0, noLink: true })
    asking = false
    buttons[response]?.run()
  }
  const goBack = (): { label: string; run: () => void }[] => {
    if (updates.canGoBack()) return [{ label: 'Go back to the last working version', run: () => { updates.back(); void restart() } }]
    return guard.candidate() ? [{ label: 'Go back to the last working version', run: () => { guard.restore(); void restart() } }] : []
  }

  listenToProcess(recorder, () => {
    if (checking) return void answerCheck(false, 'It failed again and again.')
    void choose('JAY keeps running into errors', 'Something inside JAY fails again and again. A restart usually helps. JAY saves your work first.', [{ label: 'Go on', run: () => undefined }, { label: 'Restart JAY', run: () => void restart() }, ...goBack()])
  })
  if (checking) {
    process.on('uncaughtException', (error) => void answerCheck(false, error.message))
    process.on('unhandledRejection', (reason) => void answerCheck(false, reason instanceof Error ? reason.message : 'A promise failed.'))
  }
  recorder.onChange((problem) => {
    if (checking && problem && problem.kind !== 'logged') void answerCheck(false, problem.message)
  })
  let missing: NodeJS.Timeout | undefined
  void app.whenReady().then(() => {
    missing = setTimeout(() => void choose('JAY’s window isn’t there yet', 'It should have come up by now. On a slow computer it may only need more time.', [{ label: 'Wait', run: () => undefined }, { label: 'Restart JAY', run: () => void restart() }, ...goBack()]), NEVER_MS)
  })
  // Only a start that got as far as a working window counts as one.
  app.on('will-quit', () => {
    if (isReady && !checking && !developing) {
      guard.ended()
      updates.ended()
    }
    desk?.close()
  })

  const crashed = (): void => {
    clearTimeout(settling)
    if (checking) return void answerCheck(false, 'Its window crashed.')
    crashes = [...crashes.filter((at) => Date.now() - at < CRASHES_MS), Date.now()]
    if (crashes.length <= MOST_CRASHES) return reload()
    // Something is wrong for good, and starting over and over wouldn't help.
    void choose('JAY’s window keeps crashing', 'JAY opened it again a few times and stopped, so that this doesn’t go on forever. Your work is saved.', [
      { label: 'Quit JAY', run: () => app.exit(1) },
      { label: 'Try once more', run: () => { crashes = []; reload() } },
      ...goBack()
    ])
  }

  return {
    guard, recorder, checking, restart,
    async open(seal) {
      const sealed = (name: string): ReturnType<typeof createJsonFile> =>
        createJsonFile(join(folder, name), { close: (text) => seal.close(Buffer.from(text, 'utf8'), `ultron/${name}`), open: (content) => seal.open(content, `ultron/${name}`).toString('utf8') })
      await recorder.attach(sealed('problems.json'))
      const source = createSource(root, app.isPackaged)
      const emit = (event: UltronEvent): void => {
        if (helpers?.isAdmin()) getWindow()?.webContents.send(IPC.ultronEvent, event)
      }
      desk = await createUltronDesk({
        guard, recorder, health, source,
        bench: createBench({ source, folder, command: process.execPath, data }),
        checkpoints: createCheckpoints({ root, folder }),
        file: sealed('repairs.json'),
        unable: developing ? 'JAY runs with “npm run dev”, which builds it anew all the time. Start it with “npm start” to repair it.' : null,
        safe: process.env['JAY_SAFE_MODE'] === '1',
        freeBytes: () => statfs(data).then(({ bavail, bsize }) => bavail * bsize, () => null),
        window: () => state,
        approve, restart, emit
      })
      desk.serve(helpers)
      const opened = desk
      if (!checking) health.start(() => undefined)
      return opened
    },
    watch(window) {
      let hanging: NodeJS.Timeout | undefined
      listenToWindow(window, recorder, (next) => {
        state = next
        clearTimeout(hanging)
        if (next === 'hanging') {
          hanging = setTimeout(() => {
            if (state === 'hanging') void choose('JAY’s window doesn’t respond', 'It may still be working on something large. Opening it again loses what wasn’t saved yet, which is usually only the last few seconds.', [{ label: 'Wait', run: () => undefined }, { label: 'Open it again', run: () => { window.webContents.forcefullyCrashRenderer() } }])
          }, HANGING_MS)
        }
      })
      window.webContents.on('render-process-gone', (_, { reason }) => {
        if (reason !== 'clean-exit') crashed()
      })
    },
    ready() {
      clearTimeout(missing)
      if (checking) return void answerCheck(true)
      isReady = true
      clearTimeout(settling)
      if (!developing) settling = setTimeout(() => {
        desk?.healthy()
        updates.healthy()
      }, HEALTHY_MS)
    },
    onCall(channel) {
      if (!ROUTINE.has(channel)) recorder.step(channel)
    },
    onFault(channel, error) {
      recorder.note({ kind: 'operation', message: `${error instanceof Error ? error.message : 'It failed'} (${channel})`, stack: error instanceof Error ? (error.stack ?? '') : '' })
    },
    serve(next) {
      helpers = next
      desk?.serve(next)
    }
  }
}
