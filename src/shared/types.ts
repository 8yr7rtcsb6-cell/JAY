import type { CloudCopySettings } from './cloudCopy'
import type { LookSettings, RenderQuality } from './look'
import type { Personality } from './personality'
import type { ShortcutChanges } from './shortcuts'
import type { DocumentInfo, Task } from './computer'
import type { Gap, SkillOffer, SkillRun } from './skills'
import type { Project } from './scene'
import type { CameraResolution } from './camera'
import type { HandSettings } from './hands'
import type { CadDesign } from './cad'
import type { CouncilSession, CouncilSetup } from './council'
import type { CloudProviderId } from './providers'
import type { VoiceSettings } from './voice'
import type { WorkspaceCommand, WorkspaceView } from './workspace'

export type Role = 'user' | 'assistant'

export interface ChatTurn {
  role: Role
  content: string
  /** Pictures the user added, as base64 JPEG. The main process decides which models get them. */
  images?: string[]
  /** Documents the user added. The main process reads them and decides which models get the text. */
  documents?: DocumentInfo[]
}

export interface AssistantRequest {
  requestId: string
  /** Full conversation, oldest first. The last turn is the user's new message. */
  turns: ChatTurn[]
  /** The user hears the reply, so it should be written to be spoken. */
  spoken?: boolean
  /** The one model the user allowed to see the pictures and documents in the last turn. */
  viewer?: string
  /** The open conversation, so JAY doesn't recall what is on screen anyway. */
  conversation?: string
  /** Set when the message may be an instruction for the 3D workspace. It describes the scene. */
  workspace?: WorkspaceView
  /** Set when the message may ask for something on the computer, such as opening an app. */
  computer?: true
  /** Set when a skill may fit, or when the message may ask for something JAY can't do yet. */
  skills?: true
}

export type AssistantErrorCode = 'offline' | 'no-model' | 'unknown-command' | 'connection' | 'limit' | 'council' | 'failed'

export type AssistantEvent = { requestId: string } & (
  /** Can come again for the same request, when another model takes over before any text. */
  | { type: 'start'; source: 'skill' | 'model'; label: string; note?: string }
  | { type: 'token'; text: string }
  /** Something on the computer: done, refused, or waiting for a click. */
  | { type: 'task'; task: Task }
  /** A skill ran. Its text comes as `token`. */
  | { type: 'made'; run: SkillRun }
  /** A skill fits, but it needs something from the user first, or it failed. */
  | { type: 'offer'; offer: SkillOffer }
  /** Nothing JAY has can do this. */
  | { type: 'gap'; gap: Gap }
  /** Which parts of a long document the model got. */
  | { type: 'note'; text: string }
  /** What a local model was reminded of. */
  | { type: 'recalled'; items: Recalled[] }
  /** Checked commands for the 3D workspace. The interface carries them out and says what changed. */
  | { type: 'build'; commands: WorkspaceCommand[] }
  /** Instead of `done`, in Council Mode: the message wasn't about the workspace, so the council gets it. */
  | { type: 'aside' }
  | { type: 'done' }
  | { type: 'error'; code: AssistantErrorCode; message: string }
)

export interface ProviderStatus {
  /** Whether Ollama answers. */
  online: boolean
  /** Models on this computer. */
  models: string[]
  /** Models from services the user connected, as `provider::model`. */
  cloud: string[]
  /** Those of both kinds that can look at pictures. */
  vision: string[]
  /** The model replies will use, or null when there is none. */
  activeModel: string | null
}

/** Progress of the one model download that can run at a time. */
export type DownloadEvent = { model: string } & (
  | { type: 'progress'; completed: number; total: number }
  | { type: 'done' }
  | { type: 'cancelled' }
  | { type: 'error'; message: string }
)

/** Eco: local AI only. Smart: JAY picks from what the user authorised. Council: several AIs work together. */
export const MODES = ['eco', 'smart', 'council'] as const
export type Mode = (typeof MODES)[number]

/** What to do when a paid service, or a limit set in JAY, allows no more. */
export const LIMIT_FALLBACKS = ['local', 'authorised', 'none'] as const
export type LimitFallback = (typeof LIMIT_FALLBACKS)[number]

export interface SmartSetup {
  /** One model for every message. Empty lets JAY choose. */
  pinned: string
  /** Paid models JAY may choose by itself. */
  authorised: string[]
  fallback: LimitFallback
}

export interface Settings {
  mode: Mode
  smart: SmartSetup
  /** Base URL of the Ollama server. */
  endpoint: string
  /** Base URL of the user's own whisper.cpp server, if they chose to use one. */
  speechEndpoint: string
  /** Empty means the system default. */
  cameraId: string
  cameraResolution: CameraResolution
  /** Only changes what people see. Models always get the picture as it is, so text stays readable. */
  cameraMirrored: boolean
  microphoneId: string
  /** Width of the left half, 0 to 1. */
  split: number
  /** The preferred local model. Empty means "use the first installed model". */
  model: string
  voice: VoiceSettings
  hands: HandSettings
  /** Whether saved memories go along to cloud models too. */
  shareMemories: boolean
  /** Whether local models are reminded of earlier conversations and work that fit the question. */
  recall: boolean
  /** Whether JAY offers to remember things the user mentions. */
  suggestMemories: boolean
  /** Nothing leaves this computer, whatever else is switched on. */
  localOnly: boolean
  /** Whether JAY looks for newer versions of itself and fetches them. It installs none without a click. */
  autoUpdate: boolean
  cloudCopy: CloudCopySettings
  /** Whether JAY may open the camera and the microphone at all. */
  allowCamera: boolean
  allowMicrophone: boolean
  personality: Personality
  look: LookSettings
  quality: RenderQuality
  shortcuts: ShortcutChanges
  /** False until the first-time set-up was finished or skipped. */
  setupDone: boolean
  council: CouncilSetup
}

/** US dollars per million tokens. */
export interface ModelPrice {
  input: number
  output: number
}

export interface CloudModel {
  id: string
  label: string
  /** Null when neither the provider nor the bundled price list has one. */
  price: ModelPrice | null
  /** True when the user entered the price. */
  ownPrice: boolean
}

export interface CloudConnection {
  id: CloudProviderId
  connected: boolean
  /** Why JAY's administrator doesn't let it be used, or null. */
  blocked: string | null
  models: CloudModel[]
  /** Ids of the models that show up in JAY. */
  enabled: string[]
  /** US dollars per month. Null means no limit. */
  limit: number | null
}

/** Totals for one model in one month. */
export interface CloudUsage {
  /** `2026-12` */
  month: string
  provider: CloudProviderId
  model: string
  requests: number
  inputTokens: number
  outputTokens: number
  /** US dollars */
  cost: number
  /** Requests that are missing from `cost`, because the price was unknown. */
  unpriced: number
  /** Requests whose tokens JAY estimated, such as stopped replies. */
  estimated: number
}

/** Requests to all paid services together. Null means no limit. */
export interface RequestCaps {
  perDay: number | null
  perMinute: number | null
}

export interface CloudCaps extends RequestCaps {
  /** The most one question may cost, in US dollars, however many models work on it. */
  perQuestion: number | null
}

/** What the interface knows about cloud services. API keys are deliberately not in here. */
export interface CloudState {
  /** Date of the bundled price list. */
  pricesDate: string
  /** US dollars per month for all services together. */
  totalLimit: number | null
  caps: CloudCaps
  requestsToday: number
  providers: CloudConnection[]
  usage: CloudUsage[]
}

export interface CloudCheck {
  ok: boolean
  message: string
  state: CloudState
}

export type CloudChange =
  | { type: 'models'; provider: CloudProviderId; enabled: string[] }
  /** Without a provider this sets the limit for all of them together. */
  | { type: 'limit'; provider: CloudProviderId | null; limit: number | null }
  | { type: 'caps'; caps: CloudCaps }
  /** Null goes back to the price JAY found itself. */
  | { type: 'price'; provider: CloudProviderId; model: string; price: ModelPrice | null }

export interface Telemetry {
  /** 0 to 1 */
  cpu: number
  /** 0 to 1 */
  memory: number
  /** Used share of the disk that holds JAY's data, 0 to 1. Null if it can't be read. */
  disk: number | null
  uptimeSeconds: number
}

export type WindowAction = 'minimize' | 'toggle-maximize' | 'close'

export interface Message {
  id: string
  role: Role
  content: string
  /** Ids of pictures that came along. The pictures themselves are never saved. */
  pictures?: string[]
  /** Documents that came along. Only their names mean anything after a restart. */
  documents?: DocumentInfo[]
  /** Set on replies once JAY knows who is answering. */
  source?: 'skill' | 'model' | 'council'
  /** Model name or command that produced the reply. */
  label?: string
  /** Why this model answered. */
  note?: string
  /** The reply changed the 3D workspace, so asking again would change it twice. */
  built?: true
  error?: { code: AssistantErrorCode; message: string }
  recalled?: Recalled[]
  suggestion?: Suggestion
}

export interface Conversation {
  id: string
  title: string
  updatedAt: number
  messages: Message[]
}

export const MEMORY_TOPICS = ['preference', 'about', 'work', 'other'] as const
export type MemoryTopic = (typeof MEMORY_TOPICS)[number]

/** Something the user told JAY to remember. Nothing gets in here without a yes. */
export interface MemoryEntry {
  id: string
  /** In the user's own words. */
  text: string
  topic: MemoryTopic
  createdAt: number
  /** Kept, but not given to any model. */
  paused?: true
}

/** Something JAY could remember, waiting for a yes or a no. */
export interface Suggestion {
  text: string
  topic: MemoryTopic
  state: 'open' | 'kept' | 'declined'
}

/** Something from an earlier day that helped with a reply. */
export interface Recalled {
  kind: CollectionName
  id: string
  title: string
}

/** Everything the user creates in JAY. It lives in one SQLite database. */
export interface Library {
  conversations: Conversation[]
  memories: MemoryEntry[]
  projects: Project[]
  councils: CouncilSession[]
  designs: CadDesign[]
}
export type CollectionName = keyof Library
