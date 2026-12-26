import { restorePhysics } from '@shared/physics'
import { MAX_PICTURES } from '@shared/camera'
import { findRole, MAX_CONTEXT_LENGTH, type CouncilMember, type CouncilSession, type CouncilStep } from '@shared/council'
import {
  DEFAULT_LIGHT,
  DEFAULT_MATERIAL,
  OBJECT_KINDS,
  repairTree,
  SUN_HEIGHT,
  type Lighting,
  type MeshSource,
  type Project,
  type SceneObject,
  type Vec3
} from '@shared/scene'
import { restoreDesign } from '@shared/cad'
import { LIBRARY_LIMITS } from '@shared/library'
import { MAX_DOCUMENTS } from '@shared/computer'
import { MEMORY_TOPICS, type CollectionName, type Conversation, type Library, type MemoryEntry, type MemoryTopic, type Message } from '@shared/types'
import { isRecord } from './guards'

export const COLLECTION_NAMES: CollectionName[] = ['conversations', 'memories', 'projects', 'councils', 'designs']

/** Each parser returns null for an entry it can't use, and the entry is dropped. */
type Parser<T> = (value: unknown) => T | null

const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => Number.isFinite(value)

export function parseList<T>(value: unknown, parse: Parser<T>): T[] {
  if (!Array.isArray(value)) return []
  return value.map(parse).filter((entry) => entry !== null)
}

function parseVec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(isNumber)) return null
  return value as Vec3
}

const isColor = (value: unknown): value is string => isText(value) && /^#[0-9a-f]{6}$/i.test(value)

/** A missing or strange value becomes the usual one. Projects from older versions lack some. */
function within(value: unknown, usual: number, min = 0, max = 1): number {
  return isNumber(value) ? Math.min(max, Math.max(min, value)) : usual
}
const flag = (value: unknown, usual: boolean): boolean => (typeof value === 'boolean' ? value : usual)

function parseSource(value: unknown): MeshSource | null {
  if (!isRecord(value)) return null
  const { asset, mesh, scale, up } = value
  if (!isText(asset) || !isNumber(mesh) || !Number.isInteger(mesh) || mesh < 0) return null
  if (!isNumber(scale) || scale <= 0) return null
  return { asset, mesh, scale, up: up === 'z' ? 'z' : 'y' }
}

const parseObject: Parser<SceneObject> = (value) => {
  if (!isRecord(value)) return null
  const { id, name, color, parentId } = value
  const kind = OBJECT_KINDS.find((entry) => entry === value['kind'])
  const position = parseVec3(value['position'])
  const rotation = parseVec3(value['rotation'])
  const scale = parseVec3(value['scale'])
  if (!isText(id) || !isText(name) || !isColor(color)) return null
  if (!kind || !position || !rotation || !scale) return null
  const source = kind === 'mesh' ? parseSource(value['source']) : null
  if (kind === 'mesh' && !source) return null
  const home = parseVec3(value['home'])
  return {
    id,
    kind,
    name,
    parentId: isText(parentId) ? parentId : null,
    position,
    rotation,
    scale,
    color,
    opacity: within(value['opacity'], DEFAULT_MATERIAL.opacity),
    roughness: within(value['roughness'], DEFAULT_MATERIAL.roughness),
    metalness: within(value['metalness'], DEFAULT_MATERIAL.metalness),
    wireframe: flag(value['wireframe'], DEFAULT_MATERIAL.wireframe),
    brightness: within(value['brightness'], 0.5),
    ...(home ? { home } : {}),
    ...(source ? { source } : {})
  }
}

function parseLight(value: unknown): Lighting {
  const light = isRecord(value) ? value : {}
  return {
    sun: within(light['sun'], DEFAULT_LIGHT.sun),
    sunColor: isColor(light['sunColor']) ? light['sunColor'] : DEFAULT_LIGHT.sunColor,
    direction: within(light['direction'], DEFAULT_LIGHT.direction, 0, 360),
    height: within(light['height'], DEFAULT_LIGHT.height, SUN_HEIGHT.min, SUN_HEIGHT.max),
    ambient: within(light['ambient'], DEFAULT_LIGHT.ambient),
    shadows: flag(light['shadows'], DEFAULT_LIGHT.shadows)
  }
}

const parseProject: Parser<Project> = (value) => {
  if (!isRecord(value)) return null
  const { id, name, updatedAt } = value
  if (!isText(id) || !isText(name) || !isNumber(updatedAt)) return null
  const objects = repairTree(parseList(value['objects'], parseObject))
  const physics = restorePhysics(value['physics'])
  const about = isText(value['about']) ? value['about'].slice(0, LIBRARY_LIMITS.about) : ''
  return { id, name, updatedAt, objects, light: parseLight(value['light']), ...(physics ? { physics } : {}), ...(about ? { about } : {}) }
}

const topicOf = (value: unknown): MemoryTopic => MEMORY_TOPICS.find((entry) => entry === value) ?? 'other'

const parseMemory: Parser<MemoryEntry> = (value) => {
  if (!isRecord(value)) return null
  const { id, text, createdAt } = value
  if (!isText(id) || !isText(text) || !isNumber(createdAt)) return null
  return { id, text, createdAt, topic: topicOf(value['topic']), ...(value['paused'] === true ? { paused: true } : {}) }
}

const parseMessage: Parser<Message> = (value) => {
  if (!isRecord(value)) return null
  const { id, role, content, source, label, note, error } = value
  if (!isText(id) || !isText(content) || (role !== 'user' && role !== 'assistant')) return null
  const message: Message = { id, role, content }
  if (source === 'skill' || source === 'model' || source === 'council') message.source = source
  const pictures = parseList(value['pictures'], (picture) => (isText(picture) && picture.length <= 64 ? picture : null))
  if (pictures.length > 0) message.pictures = pictures.slice(0, MAX_PICTURES)
  const documents = parseList(value['documents'], (entry) => {
    if (!isRecord(entry) || !isText(entry['ref']) || !isText(entry['name'])) return null
    return { ref: entry['ref'], name: entry['name'] }
  }).slice(0, MAX_DOCUMENTS)
  if (documents.length > 0) message.documents = documents
  if (isText(label)) message.label = label
  if (isText(note)) message.note = note
  if (value['built'] === true) message.built = true
  const recalled = parseList(value['recalled'], (entry) => {
    if (!isRecord(entry) || !isText(entry['id']) || !isText(entry['title'])) return null
    const kind = COLLECTION_NAMES.find((name) => name === entry['kind'])
    return kind ? { kind, id: entry['id'], title: entry['title'] } : null
  })
  if (recalled.length > 0) message.recalled = recalled
  const { suggestion } = value
  if (isRecord(suggestion) && isText(suggestion['text'])) {
    const state = (['open', 'kept', 'declined'] as const).find((entry) => entry === suggestion['state']) ?? 'declined'
    message.suggestion = { text: suggestion['text'], topic: topicOf(suggestion['topic']), state }
  }
  if (isRecord(error) && isText(error['message'])) {
    // The code only picks which live hint to show, so an old error stays plain text.
    message.error = { code: 'failed', message: error['message'] }
  }
  return message
}

const parseConversation: Parser<Conversation> = (value) => {
  if (!isRecord(value)) return null
  const { id, title, updatedAt } = value
  if (!isText(id) || !isText(title) || !isNumber(updatedAt)) return null
  return { id, title, updatedAt, messages: parseList(value['messages'], parseMessage) }
}

const parseMember: Parser<CouncilMember> = (value) => {
  if (!isRecord(value) || !isText(value['model']) || !value['model']) return null
  const role = findRole(value['role'])
  return role ? { role: role.id, model: value['model'] } : null
}

const parseStep: Parser<CouncilStep> = (value) => {
  if (!isRecord(value) || !isText(value['content'])) return null
  const { content, status, error } = value
  const standIn = isText(value['standIn']) ? { standIn: value['standIn'] } : {}
  if (status === 'failed') return { status, content, ...standIn, ...(isText(error) ? { error } : {}) }
  // Nothing runs any more once it is read back from disk.
  return { status: status === 'done' ? 'done' : 'stopped', content, ...standIn }
}

export const parseCouncil: Parser<CouncilSession> = (value) => {
  if (!isRecord(value)) return null
  const { id, question, createdAt, chair, context, error } = value
  if (!isText(id) || !isText(question) || !isNumber(createdAt) || !isText(chair) || !chair) return null
  const members = parseList(value['members'], parseMember)
  if (new Set(members.map(({ role }) => role)).size !== members.length) return null
  const saved = isRecord(value['steps']) ? value['steps'] : {}
  const steps: CouncilSession['steps'] = {}
  const names = members.flatMap(({ role }) => [`answer:${role}`, `review:${role}`] as const)
  for (const name of [...names, 'comparison', 'final'] as const) {
    const step = parseStep(saved[name])
    if (step) steps[name] = step
  }
  return {
    id,
    question,
    createdAt,
    chair,
    members,
    steps,
    ...(isText(context) && context ? { context: context.slice(0, MAX_CONTEXT_LENGTH) } : {}),
    ...(isText(error) ? { error } : {})
  }
}

export const PARSERS: { [Name in CollectionName]: Parser<Library[Name][number]> } = {
  conversations: parseConversation,
  memories: parseMemory,
  projects: parseProject,
  councils: parseCouncil,
  designs: restoreDesign
}
