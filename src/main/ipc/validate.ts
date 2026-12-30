import { CAMERA_RESOLUTIONS, isPicture, MAX_PICTURES } from '@shared/camera'
import { CONFIDENCE_RANGE, PALM_ACTIONS, TURN_SPEED_RANGE, type GestureSettings, type HandCalibration, type HandSettings } from '@shared/hands'
import { QUALITY_CHOICES, TEXT_SIZES, THEMES, type LookSettings } from '@shared/look'
import { HUMOURS, LENGTHS, MANNERS, PERSONALITY_LIMITS, type Personality } from '@shared/personality'
import { COLLECTION_NAMES } from '../services/collections'
import { cleanShortcuts } from '@shared/shortcuts'
import { normalizeEndpoint } from '@shared/endpoint'
import {
  COUNCIL_ROLES,
  MAX_QUESTION_LENGTH,
  MIN_MEMBERS,
  type CouncilRequest,
  type CouncilSeating,
  type CouncilSession,
  type CouncilSetup
} from '@shared/council'
import {
  LIMIT_FALLBACKS,
  MODES,
  type SmartSetup
} from '@shared/types'
import {
  isPiperVoice,
  LISTEN_MODES,
  LISTEN_RATE,
  MAX_SPOKEN_LENGTH,
  SPEED_RANGE,
  SPOKEN_LANGUAGES,
  SPOKEN_REPLIES,
  SYSTEM_VOICE,
  VOICE_FILE_IDS,
  WHISPER_MODELS,
  type ListenMode,
  type SpeakRequest,
  type VoiceFileId,
  type VoiceSettings
} from '@shared/voice'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type {
  AssistantRequest,
  ChatTurn,
  CloudChange,
  ModelPrice,
  Settings,
  WindowAction
} from '@shared/types'
import { findProvider, isCloudModel, type CloudProviderId } from '@shared/providers'
import { parseCouncil } from '../services/collections'
import { isModelName } from '@shared/models'
import { MAX_DOCUMENTS, type DocumentInfo } from '@shared/computer'
import { isRecord } from '../services/guards'
import { parseView } from '@shared/workspace'

/** IPC input comes from the renderer, so it is checked before anything uses it. */

function fail(what: string): never {
  throw new TypeError(`Invalid ${what}`)
}

export function parseRequestId(value: unknown): string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64
    ? value
    : fail('request id')
}

function parseDocuments(value: unknown): DocumentInfo[] {
  if (!Array.isArray(value) || value.length > MAX_DOCUMENTS) return fail('documents')
  return value.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry['name'] !== 'string' || entry['name'].length > 300) return fail('document')
    return { ref: parseRequestId(entry['ref']), name: entry['name'] }
  })
}

function parseTurn(value: unknown): ChatTurn {
  if (!isRecord(value)) return fail('turn')
  const { role, content, images } = value
  const documents = value['documents'] === undefined ? {} : { documents: parseDocuments(value['documents']) }
  if (role !== 'user' && role !== 'assistant') return fail('turn role')
  if (typeof content !== 'string') return fail('turn content')
  if (images === undefined) return { role, content, ...documents }
  const valid = role === 'user' && Array.isArray(images) && images.length <= MAX_PICTURES && images.every(isPicture)
  return valid ? { role, content, images, ...documents } : fail('pictures')
}

export function parseAssistantRequest(value: unknown): AssistantRequest {
  if (!isRecord(value) || !Array.isArray(value['turns'])) return fail('assistant request')
  const turns = value['turns'].map(parseTurn)
  if (turns.at(-1)?.role !== 'user') return fail('assistant request: last turn must be the user')
  const { viewer } = value
  if (viewer !== undefined && (typeof viewer !== 'string' || viewer.length > 300)) return fail('viewer')
  return {
    requestId: parseRequestId(value['requestId']),
    turns,
    ...(viewer ? { viewer } : {}),
    ...(value['spoken'] === true ? { spoken: true } : {}),
    ...(value['conversation'] === undefined ? {} : { conversation: parseRequestId(value['conversation']) }),
    ...(value['workspace'] === undefined ? {} : { workspace: parseView(value['workspace']) }),
    ...(value['computer'] === true ? { computer: true } : {}),
    ...(value['skills'] === true ? { skills: true } : {})
  }
}

function checkCouncil(session: CouncilSession | null): CouncilSession {
  if (!session || session.members.length < MIN_MEMBERS || !session.question.trim()) return fail('council')
  if (session.question.length > MAX_QUESTION_LENGTH) return fail('council question')
  parseRequestId(session.id)
  return session
}

export function parseCouncilRequest(value: unknown): CouncilRequest {
  const session = checkCouncil(parseCouncil(isRecord(value) ? { ...value, createdAt: 0 } : null))
  const { id, question, members, chair, context } = session
  return { id, question, members, chair, ...(context ? { context } : {}) }
}

export function parseCouncilSeating(value: unknown): CouncilSeating {
  const { members, chair } = parseCouncilRequest({ ...(isRecord(value) ? value : {}), id: 'seats', question: 'seats' })
  return { members, chair }
}

export const parseCouncilSession = (value: unknown): CouncilSession => checkCouncil(parseCouncil(value))

function parseCouncilSetup(value: Record<string, unknown>): CouncilSetup {
  const saved = isRecord(value['seats']) ? value['seats'] : {}
  const seats: CouncilSetup['seats'] = {}
  for (const { id } of COUNCIL_ROLES) {
    const model = saved[id]
    if (typeof model === 'string') seats[id] = model
  }
  return { seats, chair: typeof value['chair'] === 'string' ? value['chair'] : '' }
}

function parseSmartSetup({ pinned, authorised, fallback }: Record<string, unknown>): SmartSetup {
  return {
    pinned: typeof pinned === 'string' ? pinned : '',
    // Only paid models need permission, and anything unclear is left out.
    authorised: Array.isArray(authorised)
      ? authorised.filter((id): id is string => typeof id === 'string' && isCloudModel(id))
      : [],
    fallback: LIMIT_FALLBACKS.find((entry) => entry === fallback) ?? 'local'
  }
}

const within = (value: unknown, min: number, max: number, otherwise: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : otherwise

function parseVoiceSettings(value: Record<string, unknown>): VoiceSettings {
  const usual = DEFAULT_SETTINGS.voice
  const flag = (key: 'wake' | 'autoSend' | 'talkOver' | 'microphoneMuted' | 'voiceMuted'): boolean =>
    typeof value[key] === 'boolean' ? value[key] : usual[key]
  const { voice } = value
  const knownVoice =
    typeof voice === 'string' &&
    voice.length <= 300 &&
    (isPiperVoice(voice) || voice === SYSTEM_VOICE || voice.startsWith(`${SYSTEM_VOICE}:`))
  return {
    wake: flag('wake'),
    autoSend: flag('autoSend'),
    talkOver: flag('talkOver'),
    microphoneMuted: flag('microphoneMuted'),
    voiceMuted: flag('voiceMuted'),
    replies: SPOKEN_REPLIES.find((entry) => entry === value['replies']) ?? usual.replies,
    voice: knownVoice ? voice : usual.voice,
    speed: within(value['speed'], SPEED_RANGE.min, SPEED_RANGE.max, usual.speed),
    volume: within(value['volume'], 0, 1, usual.volume),
    language: SPOKEN_LANGUAGES.find(([code]) => code === value['language'])?.[0] ?? usual.language,
    recogniser:
      value['recogniser'] === 'server'
        ? 'server'
        : (WHISPER_MODELS.find(({ id }) => id === value['recogniser'])?.id ?? usual.recogniser)
  }
}

/** Null unless the numbers describe a hand that can be told open from closed. */
function parseHandCalibration(value: unknown): HandCalibration | null {
  if (!isRecord(value)) return null
  const number = (key: string, min: number, max: number): number => within(value[key], min, max, NaN)
  const fingers = (key: string): number[] => {
    const list = value[key]
    return Array.isArray(list) && list.length === 4 ? list.map((entry) => within(entry, 0, 1, NaN)) : [NaN]
  }
  const calibration: HandCalibration = {
    pinchOpen: number('pinchOpen', 0, 3),
    pinchClosed: number('pinchClosed', 0, 3),
    straight: fingers('straight'),
    curled: fingers('curled'),
    roll: number('roll', -180, 180)
  }
  const { pinchOpen, pinchClosed, straight, curled, roll } = calibration
  const makesSense =
    !Number.isNaN(roll) &&
    pinchOpen - pinchClosed > 0.05 &&
    straight.every((open, finger) => open - (curled[finger] ?? NaN) > 0.05)
  return makesSense ? calibration : null
}

function parseGestures(value: unknown): GestureSettings {
  const usual = DEFAULT_SETTINGS.hands.gestures
  if (!isRecord(value)) return usual
  const flag = (key: 'turn' | 'resize' | 'highlight'): boolean => (typeof value[key] === 'boolean' ? value[key] : usual[key])
  return {
    turn: flag('turn'),
    resize: flag('resize'),
    highlight: flag('highlight'),
    turnSpeed: within(value['turnSpeed'], TURN_SPEED_RANGE.min, TURN_SPEED_RANGE.max, usual.turnSpeed),
    use: (['both', 'left', 'right'] as const).find((entry) => entry === value['use']) ?? usual.use,
    palm: PALM_ACTIONS.find((entry) => entry === value['palm']) ?? usual.palm
  }
}

/** One of a list of choices with an id, or the usual one. */
const choice = <T extends string>(list: readonly { id: T }[], value: unknown, usual: T): T => list.find(({ id }) => id === value)?.id ?? usual

const words = (value: unknown, most: number): string => (typeof value === 'string' ? value.trim().slice(0, most) : '')

function parsePersonality(value: Record<string, unknown>): Personality {
  const usual = DEFAULT_SETTINGS.personality
  return {
    manner: choice(MANNERS, value['manner'], usual.manner),
    humour: choice(HUMOURS, value['humour'], usual.humour),
    length: choice(LENGTHS, value['length'], usual.length),
    // On one line, so a name can't pass for instructions.
    callMe: words(value['callMe'], PERSONALITY_LIMITS.callMe).replace(/\s+/g, ' '),
    wishes: words(value['wishes'], PERSONALITY_LIMITS.wishes)
  }
}

function parseLook(value: Record<string, unknown>): LookSettings {
  const usual = DEFAULT_SETTINGS.look
  return {
    theme: choice(THEMES, value['theme'], usual.theme),
    textSize: choice(TEXT_SIZES, value['textSize'], usual.textSize),
    calm: value['calm'] === true
  }
}

function parseHandSettings(value: Record<string, unknown>): HandSettings {
  const usual = DEFAULT_SETTINGS.hands
  const { min, max } = CONFIDENCE_RANGE
  return {
    enabled: typeof value['enabled'] === 'boolean' ? value['enabled'] : usual.enabled,
    control: typeof value['control'] === 'boolean' ? value['control'] : usual.control,
    skeleton: typeof value['skeleton'] === 'boolean' ? value['skeleton'] : usual.skeleton,
    smoothing: within(value['smoothing'], 0, 1, usual.smoothing),
    sensitivity: within(value['sensitivity'], 0, 1, usual.sensitivity),
    detection: within(value['detection'], min, max, usual.detection),
    tracking: within(value['tracking'], min, max, usual.tracking),
    card: typeof value['card'] === 'boolean' ? value['card'] : usual.card,
    gestures: parseGestures(value['gestures']),
    calibration: parseHandCalibration(value['calibration'])
  }
}

/** Keeps the fields that are valid and drops the rest. */
export function parseSettingsPatch(value: unknown): Partial<Settings> {
  if (!isRecord(value)) return {}
  const patch: Partial<Settings> = {}
  for (const key of ['endpoint', 'speechEndpoint'] as const) {
    const endpoint = typeof value[key] === 'string' ? normalizeEndpoint(value[key]) : null
    if (endpoint) patch[key] = endpoint
  }
  for (const key of ['model', 'cameraId', 'microphoneId'] as const) {
    if (typeof value[key] === 'string') patch[key] = value[key].trim()
  }
  const { split } = value
  if (typeof split === 'number' && split > 0 && split < 1) patch.split = split
  const resolution = CAMERA_RESOLUTIONS.find(({ id }) => id === value['cameraResolution'])
  if (resolution) patch.cameraResolution = resolution.id
  for (const key of ['cameraMirrored', 'shareMemories', 'recall', 'suggestMemories', 'localOnly', 'autoUpdate', 'allowCamera', 'allowMicrophone', 'setupDone'] as const) {
    if (typeof value[key] === 'boolean') patch[key] = value[key]
  }
  if (isRecord(value['personality'])) patch.personality = parsePersonality(value['personality'])
  if (isRecord(value['look'])) patch.look = parseLook(value['look'])
  const quality = QUALITY_CHOICES.find(({ id }) => id === value['quality'])
  if (quality) patch.quality = quality.id
  const copy = value['cloudCopy']
  if (isRecord(copy) && Array.isArray(copy['kinds'])) {
    const wanted: unknown[] = copy['kinds']
    patch.cloudCopy = { auto: copy['auto'] === true, kinds: COLLECTION_NAMES.filter((name) => wanted.includes(name)) }
  }
  if (isRecord(value['shortcuts'])) patch.shortcuts = cleanShortcuts(value['shortcuts'])
  if (isRecord(value['voice'])) patch.voice = parseVoiceSettings(value['voice'])
  if (isRecord(value['hands'])) patch.hands = parseHandSettings(value['hands'])
  const mode = MODES.find((entry) => entry === value['mode'])
  if (mode) patch.mode = mode
  if (isRecord(value['smart'])) patch.smart = parseSmartSetup(value['smart'])
  if (isRecord(value['council'])) patch.council = parseCouncilSetup(value['council'])
  return patch
}

/** `name`, `name:tag` or `namespace/name:tag`, as in Ollama's library. */
export function parseModelName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  return isModelName(name) ? name : fail('model name')
}

export function parseProviderId(value: unknown): CloudProviderId {
  return findProvider(value)?.id ?? fail('provider')
}

/** An amount in US dollars. */
function parseAmount(value: unknown): number {
  return typeof value === 'number' && value >= 0 && value <= 1_000_000 ? value : fail('amount')
}

function parsePrice(value: unknown): ModelPrice {
  if (!isRecord(value)) return fail('price')
  return { input: parseAmount(value['input']), output: parseAmount(value['output']) }
}

/** A whole number of requests, or null for no limit. */
function parseCap(value: unknown): number | null {
  if (value === null) return null
  return Number.isInteger(value) ? parseAmount(value) : fail('request limit')
}

export function parseCloudChange(value: unknown): CloudChange {
  if (!isRecord(value)) return fail('change')
  const { type, provider, enabled, limit, model, price } = value
  switch (type) {
    case 'models': {
      if (!Array.isArray(enabled)) return fail('models')
      const ids = enabled.filter((id) => typeof id === 'string')
      return { type, provider: parseProviderId(provider), enabled: ids }
    }
    case 'limit':
      return {
        type,
        provider: provider === null ? null : parseProviderId(provider),
        limit: limit === null ? null : parseAmount(limit)
      }
    case 'caps': {
      const { caps } = value
      if (!isRecord(caps)) return fail('limits')
      const { perQuestion, perDay, perMinute } = caps
      return {
        type,
        caps: {
          perQuestion: perQuestion === null ? null : parseAmount(perQuestion),
          perDay: parseCap(perDay),
          perMinute: parseCap(perMinute)
        }
      }
    }
    case 'price':
      if (typeof model !== 'string' || !model || model.length > 200) return fail('model')
      return {
        type,
        provider: parseProviderId(provider),
        model,
        price: price === null ? null : parsePrice(price)
      }
    default:
      return fail('change')
  }
}

export function parseListenMode(value: unknown): ListenMode {
  return LISTEN_MODES.find((mode) => mode === value) ?? fail('listening mode')
}

/** At most a second at a time. */
export function parseSound(value: unknown): Float32Array {
  return value instanceof Float32Array && value.length <= LISTEN_RATE ? value : fail('sound')
}

export function parseSpeakRequest(value: unknown): SpeakRequest {
  if (!isRecord(value)) return fail('speech')
  const { text, voice } = value
  if (typeof text !== 'string' || text.length > MAX_SPOKEN_LENGTH) return fail('text to speak')
  if (voice === undefined) return { text }
  return typeof voice === 'string' && isPiperVoice(voice) ? { text, voice } : fail('voice')
}

export function parseVoiceFile(value: unknown): VoiceFileId {
  return VOICE_FILE_IDS.find((id) => id === value) ?? fail('voice file')
}

export function parseWindowAction(value: unknown): WindowAction {
  return value === 'minimize' || value === 'toggle-maximize' || value === 'close'
    ? value
    : fail('window action')
}
