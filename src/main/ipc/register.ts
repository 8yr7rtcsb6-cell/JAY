import { dialog, ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { AssetReply } from '@shared/assets'
import type { CouncilEvent } from '@shared/council'
import { parseDesign } from '@shared/cad'
import { TOOL_INFO, type WorkReply } from '@shared/engineering'
import { Refusal } from '@shared/fields'
import { parseMachine } from '@shared/forge'
import { IPC } from '@shared/ipc'
import { findProvider } from '@shared/providers'
import type { EventType } from '@shared/security'
import { AssetError } from '../assets/check'
import { parseAssetChange, parseAssetDetails, parseAssetId, parseAssetUpload, parseFolders } from '../assets/parse'
import type { AssetStore } from '../assets/store'
import type { Assistant } from '../assistant/assistant'
import type { ModelDownloads } from '../assistant/downloads'
import type { ChatProvider } from '../assistant/providers/types'
import type { Council } from '../council/council'
import type { Cloud } from '../cloud/cloud'
import { parseBuild, parseDraw, parseMeasure, parseMeshRequest, parseStepBytes, parseTool } from '../engineering/parse'
import { WorkError } from '../engineering/launch'
import type { Toolbox } from '../engineering/toolbox'
import type { Workshop } from '../engineering/workshop'
import type { Forge } from '../forge/forge'
import { ForgeError } from '../forge/gcode'
import { parseAct, parseCamera, parseId, parseMachineChange, parseOpen, parsePace, parsePrepare, parsePresetName, parseStart } from '../forge/parse'
import type { ComputerDesk } from '../computer/desk'
import type { Desk } from '../memory/desk'
import { PlanError, type Plan } from '../plan/plan'
import type { SettingsStore } from '../services/settings'
import type { TelemetryReader } from '../services/telemetry'
import type { Voice } from '../voice/voice'
import type { CloudCopy } from '../sync/cloudCopy'
import type { Account } from '../account/account'
import { saveOriginal } from '../assets/saving'
import { isOwnPage } from '../window'
import type { Admin } from '../account/admin'
import { registerAccount } from './account'
import { registerAdmin } from './admin'
import { registerCloudCopy } from './cloudCopy'
import { registerComputer } from './computer'
import { registerLibrary } from './library'
import { registerMedia } from './media'
import { registerSkills } from './skills'
import type { MediaStudio } from '../media/studio'
import type { SkillsDesk } from '../skills/desk'
import {
  parseAssistantRequest,
  parseCloudChange,
  parseCouncilRequest,
  parseCouncilSeating,
  parseCouncilSession,
  parseListenMode,
  parseModelName,
  parseProviderId,
  parseRequestId,
  parseSettingsPatch,
  parseSound,
  parseSpeakRequest,
  parseVoiceFile,
  parseWindowAction
} from './validate'

/** Passes on what the user should read. Anything else is a fault and stays an error. */
async function answer<T>(work: Promise<T>): Promise<AssetReply<T>> {
  try {
    return { ok: true, value: await work }
  } catch (error) {
    if (error instanceof AssetError) return { ok: false, message: error.message }
    throw error
  }
}

/** The same for programs and machines. A refusal says which value isn't allowed, so it is worth reading. */
async function work<T>(start: () => Promise<T>): Promise<WorkReply<T>> {
  try {
    return { ok: true, value: await start() }
  } catch (error) {
    if (error instanceof WorkError) return { ok: false, message: error.message, ...error.where }
    if (error instanceof Refusal || error instanceof ForgeError || error instanceof PlanError) return { ok: false, message: error.message }
    throw error
  }
}

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void
interface Gate {
  handle: Handle
  /** For messages nobody waits for. */
  listen: Handle
  /** Takes every handler away again, so whoever asks finds nothing there. */
  close: () => void
}

interface GateOptions {
  getWindow: () => BrowserWindow | null
  onStranger: (channel: string) => void
  /** Somebody asked for something. Only its name is passed on, never what was in it. */
  onCall?: (channel: string) => void
  onFault?: (channel: string, error: unknown) => void
}

/** Only the top frame of JAY's own page may call in, and it hears nothing about faults inside. */
export function createGate({ getWindow, onStranger, onCall, onFault }: GateOptions): Gate {
  const check = (event: IpcMainEvent | IpcMainInvokeEvent, channel: string): BrowserWindow => {
    const window = getWindow()
    const frame = event.senderFrame
    if (!window || !frame || frame !== window.webContents.mainFrame || !isOwnPage(frame.url)) {
      onStranger(channel)
      throw new Error('Rejected IPC call from an unknown sender')
    }
    return window
  }
  const channels: string[] = []
  const heard: string[] = []
  return {
    handle: (channel, run) => {
      ipcMain.handle(channel, async (event, input: unknown) => {
        const window = check(event, channel)
        onCall?.(channel)
        try {
          return await run(window, input)
        } catch (error) {
          onFault?.(channel, error)
          throw error
        }
      })
      channels.push(channel)
    },
    listen: (channel, run) => {
      ipcMain.on(channel, (event, input: unknown) => {
        try {
          run(check(event, channel), input)
        } catch (error) {
          console.warn('[jay] A message was refused', channel, error instanceof Error ? error.name : '')
        }
      })
      heard.push(channel)
    },
    close: () => {
      for (const channel of channels.splice(0)) ipcMain.removeHandler(channel)
      for (const channel of heard.splice(0)) ipcMain.removeAllListeners(channel)
    }
  }
}

export function registerWindow(handle: Handle): void {
  handle(IPC.windowAction, (window, input) => {
    switch (parseWindowAction(input)) {
      case 'minimize':
        return window.minimize()
      case 'toggle-maximize':
        return window.isMaximized() ? window.unmaximize() : window.maximize()
      case 'close':
        return window.close()
    }
  })
}

export interface HomeServices {
  assistant: Assistant
  council: Council
  provider: ChatProvider
  downloads: ModelDownloads
  cloud: Cloud
  voice: Voice
  desk: Desk
  cloudCopy: CloudCopy
  account: Account
  admin: Admin
  computer: ComputerDesk
  skills: SkillsDesk
  assets: AssetStore
  media: MediaStudio
  toolbox: Toolbox
  workshop: Workshop
  forge: Forge
  settings: SettingsStore
  plan: Plan
  summonTaken: () => boolean
  telemetry: TelemetryReader
  /** For the security log. */
  note: (type: EventType, detail?: string) => void
}

/** Everything that belongs to an account. These handlers exist only while somebody is signed in. */
export function registerHome({ handle, listen }: Pick<Gate, 'handle' | 'listen'>, deps: HomeServices): void {
  registerComputer(handle, deps.computer)
  registerSkills(handle, deps.skills, deps.plan.requireSeats)
  registerMedia(handle, deps.media)
  registerCloudCopy(handle, deps.cloudCopy)
  registerAccount(handle, deps.account)
  registerAdmin(handle, deps.admin)

  handle(IPC.assistantSend, (window, input) =>
    deps.assistant.send(parseAssistantRequest(input), (event) => {
      if (!window.isDestroyed()) window.webContents.send(IPC.assistantEvent, event)
    })
  )
  handle(IPC.assistantCancel, (_, input) => deps.assistant.cancel(parseRequestId(input)))
  const sendCouncil = (window: BrowserWindow) => (event: CouncilEvent) => {
    if (!window.isDestroyed()) window.webContents.send(IPC.councilEvent, event)
  }
  handle(IPC.councilRun, (window, input) => {
    const request = parseCouncilRequest(input)
    deps.plan.requireSeats(request.members.length)
    return deps.council.run(request, sendCouncil(window))
  })
  handle(IPC.councilCombine, (window, input) =>
    deps.council.combine(parseCouncilSession(input), sendCouncil(window))
  )
  handle(IPC.councilEstimate, (_, input) => deps.council.estimate(parseCouncilSeating(input)))
  handle(IPC.councilCancel, (_, input) => deps.council.cancel(parseRequestId(input)))
  handle(IPC.providerStatus, () => deps.provider.status())
  handle(IPC.modelDownload, (window, input) =>
    deps.downloads.start(parseModelName(input), (event) => {
      if (!window.isDestroyed()) window.webContents.send(IPC.modelDownloadEvent, event)
    })
  )
  handle(IPC.modelDownloadCancel, () => deps.downloads.cancel())
  handle(IPC.cloudState, () => deps.cloud.state())
  handle(IPC.cloudConnect, async (_, input) => {
    const provider = parseProviderId(input)
    const result = await deps.cloud.connect(provider)
    if (result.ok) deps.note('key-saved', findProvider(provider)?.name)
    return result
  })
  handle(IPC.cloudTest, (_, input) => deps.cloud.test(parseProviderId(input)))
  handle(IPC.cloudDisconnect, async (_, input) => {
    const provider = parseProviderId(input)
    const state = await deps.cloud.disconnect(provider)
    deps.note('key-removed', findProvider(provider)?.name)
    return state
  })
  handle(IPC.cloudChange, (_, input) => deps.cloud.change(parseCloudChange(input)))
  handle(IPC.voiceStatus, () => deps.voice.status())
  handle(IPC.voiceListen, (_, input) => deps.voice.listen(parseListenMode(input)))
  // Ten times a second and nobody waits for an answer, so this one is a plain message.
  listen(IPC.voiceSound, (_, input) => deps.voice.feed(parseSound(input)))
  handle(IPC.voiceSpeak, (_, input) => deps.voice.speak(parseSpeakRequest(input)))
  handle(IPC.voiceInstall, (window, input) =>
    deps.voice.install(parseVoiceFile(input), (progress) => {
      if (!window.isDestroyed()) window.webContents.send(IPC.voiceInstallEvent, progress)
    })
  )
  handle(IPC.voiceInstallCancel, () => deps.voice.cancelInstall())
  handle(IPC.voiceRemove, (_, input) => deps.voice.remove(parseVoiceFile(input)))
  registerLibrary(handle, deps.desk)
  handle(IPC.assetsList, () => deps.assets.list())
  handle(IPC.assetsAdd, (_, input) => answer(deps.assets.add(parseAssetUpload(input))))
  handle(IPC.assetsFinish, (_, input) => answer(deps.assets.finish(parseAssetDetails(input))))
  handle(IPC.assetsRead, (_, input) => answer(deps.assets.read(parseAssetId(input))))
  handle(IPC.assetsChange, (_, input) => deps.assets.change(parseAssetChange(input)))
  handle(IPC.assetsFolders, (_, input) => deps.assets.setFolders(parseFolders(input)))
  handle(IPC.assetsRemove, (_, input) => deps.assets.remove(parseAssetId(input)))
  handle(IPC.assetsSave, (window, input) => answer(saveOriginal(window, deps.assets, parseAssetId(input))))
  handle(IPC.toolsStatus, (_, input) => deps.toolbox.status(input === true))
  handle(IPC.toolsChoose, async (window, input) => {
    const tool = parseTool(input)
    // The path comes from the system's dialog, never from the window's own code.
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: `Where is ${TOOL_INFO[tool].name}?`,
      properties: ['openFile']
    })
    const [path] = filePaths
    return canceled || !path ? deps.toolbox.status() : deps.toolbox.choose(tool, path)
  })
  handle(IPC.toolsForget, (_, input) => deps.toolbox.choose(parseTool(input), null))
  handle(IPC.toolsCancel, (_, input) => {
    const tool = parseTool(input)
    if (tool === 'orcaslicer') deps.forge.cancelPrepare()
    else deps.workshop.cancel(tool)
  })
  /** For what a plan includes. Building, measuring and exporting stay open, so that nobody loses their own designs. */
  const advanced = <T>(start: () => Promise<T>): Promise<WorkReply<T>> =>
    work(async () => {
      deps.plan.require('cad')
      return start()
    })
  handle(IPC.toolsMesh, (_, input) => advanced(async () => deps.workshop.mesh(parseMeshRequest(input))))
  handle(IPC.cadBuild, (_, input) => work(async () => deps.workshop.build(parseBuild(input))))
  handle(IPC.cadMeasure, (_, input) => work(async () => deps.workshop.measure(parseMeasure(input))))
  handle(IPC.cadClashes, (_, input) => advanced(async () => deps.workshop.clashes(parseDesign(input))))
  handle(IPC.cadDraw, (_, input) => advanced(async () => deps.workshop.draw(parseDraw(input))))
  handle(IPC.cadExport, (_, input) => work(async () => deps.workshop.exportStep(parseDesign(input))))
  handle(IPC.cadImport, (_, input) => advanced(async () => deps.workshop.importStep(parseStepBytes(input))))
  handle(IPC.forgeData, () => work(async () => deps.forge.data()))
  handle(IPC.forgeAdd, (_, input) => work(async () => deps.forge.add(parseMachine(input))))
  handle(IPC.forgeChange, (_, input) => work(async () => {
    const change = parseMachineChange(input)
    return deps.forge.change(change.id, change.machine)
  }))
  handle(IPC.forgeRemove, (_, input) => work(async () => deps.forge.remove(parseId(input))))
  handle(IPC.forgeConnect, (_, input) => work(async () => deps.forge.connect(parseId(input))))
  handle(IPC.forgeAsk, (_, input) => work(async () => deps.forge.ask(parseId(input))))
  handle(IPC.forgeCancelAsk, () => work(async () => deps.forge.cancelAsk()))
  handle(IPC.forgeForget, (_, input) => work(async () => deps.forge.forget(parseId(input))))
  handle(IPC.forgeStatuses, () => work(async () => deps.forge.statuses()))
  handle(IPC.forgePrinters, () => work(async () => deps.forge.printers()))
  handle(IPC.forgeChoices, (_, input) => work(async () => deps.forge.choices(parsePresetName(input))))
  handle(IPC.forgePrepare, (_, input) => work(async () => deps.forge.prepare(parsePrepare(input))))
  handle(IPC.forgeCancelPrepare, () => work(async () => deps.forge.cancelPrepare()))
  handle(IPC.forgeOpen, (_, input) => work(async () => {
    const opened = parseOpen(input)
    return deps.forge.open(opened.machine, opened.name, opened.file)
  }))
  handle(IPC.forgePath, (_, input) => work(async () => deps.forge.path(parseId(input))))
  handle(IPC.forgeFile, (_, input) => work(async () => deps.forge.file(parseId(input))))
  handle(IPC.forgeRemoveJob, (_, input) => work(async () => deps.forge.removeJob(parseId(input))))
  handle(IPC.forgeStart, (_, input) => work(async () => deps.forge.start(parseStart(input))))
  handle(IPC.forgeAct, (_, input) => work(async () => {
    const act = parseAct(input)
    return deps.forge.act(act.id, act.action)
  }))
  handle(IPC.forgeSetPace, (_, input) => work(async () => {
    const set = parsePace(input)
    return deps.forge.setPace(set.id, set.pace)
  }))
  handle(IPC.forgeFindCamera, (_, input) => work(async () => deps.forge.findCamera(parseId(input))))
  handle(IPC.forgeAllowCamera, (_, input) => work(async () => {
    const camera = parseCamera(input)
    return deps.forge.allowCamera(camera.id, camera.address)
  }))
  handle(IPC.forgePicture, (_, input) => work(async () => deps.forge.picture(parseId(input))))
  handle(IPC.settingsGet, () => deps.settings.get())
  handle(IPC.summonTaken, () => deps.summonTaken())
  handle(IPC.settingsUpdate, (_, input) => deps.settings.update(parseSettingsPatch(input)))
  handle(IPC.planAccess, () => deps.plan.access())
  handle(IPC.telemetryRead, () => deps.telemetry.read())
}
