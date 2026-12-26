import { isAbsolute } from 'node:path'
import { canBe, DEFAULT_PERMISSIONS, isSite, PERMISSION_IDS, type Permissions } from '@shared/computer'
import type { JsonFile } from '../services/jsonFile'
import { isRecord } from '../services/guards'

export interface SavedApp {
  id: string
  name: string
  /** The program's own entry on this system, such as a .desktop file. */
  entry: string
}
export interface SavedFolder {
  id: string
  path: string
  change: boolean
}
export interface Rules {
  paused: boolean
  permissions: Permissions
  apps: SavedApp[]
  folders: SavedFolder[]
  sites: string[]
}

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most
const listFrom = <T>(value: unknown, read: (entry: Record<string, unknown>) => T | null): T[] =>
  (Array.isArray(value) ? value : []).flatMap((entry: unknown) => (isRecord(entry) ? (read(entry) ?? []) : []))

/** Whatever can't be read is not allowed. A damaged file never opens a door. */
export function parseRules(value: unknown): Rules {
  const saved = isRecord(value) ? value : {}
  const levels = isRecord(saved['permissions']) ? saved['permissions'] : {}
  const permissions = Object.fromEntries(
    PERMISSION_IDS.map((id) => {
      const level = levels[id]
      if (canBe(id, level)) return [id, level]
      return [id, level === undefined ? DEFAULT_PERMISSIONS[id] : 'off']
    })
  ) as Permissions
  return {
    paused: saved['paused'] === true,
    permissions,
    apps: listFrom(saved['apps'], ({ id, name, entry }) => (isText(id, 64) && isText(name, 200) && isText(entry, 4096) && isAbsolute(entry) ? { id, name, entry } : null)),
    folders: listFrom(saved['folders'], ({ id, path, change }) => (isText(id, 64) && isText(path, 4096) && isAbsolute(path) ? { id, path, change: change === true } : null)),
    sites: (Array.isArray(saved['sites']) ? saved['sites'] : []).filter(isSite)
  }
}

export interface RuleStore {
  get: () => Rules
  update: (patch: Partial<Rules>) => Promise<void>
}

export async function createRuleStore(file: JsonFile): Promise<RuleStore> {
  let rules = parseRules(await file.read())
  return {
    get: () => rules,
    async update(patch) {
      const before = rules
      rules = { ...rules, ...patch }
      try {
        await file.write(rules)
      } catch (error) {
        // What couldn't be saved doesn't count, so the next start holds no surprise.
        rules = before
        throw error
      }
    }
  }
}
