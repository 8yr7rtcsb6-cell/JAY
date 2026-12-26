import { basename, extname } from 'node:path'
import { SKILL_LIMITS } from '@shared/skills'
import { SkillError } from './error'

/** What a skill may hand out. Nothing in here runs when somebody opens it, and nothing in here drives a machine. */
const TYPES: Record<string, string | null> = {
  '.txt': null, '.md': null, '.csv': null, '.tsv': null, '.json': null, '.xml': null, '.yaml': null, '.yml': null, '.toml': null, '.log': null, '.ics': null, '.vcf': null, '.srt': null, '.vtt': null, '.gpx': null,
  '.geojson': null, '.pdf': null, '.xlsx': null, '.docx': null, '.stl': null, '.obj': null, '.wav': null, '.mid': null,
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp'
}
const MOST_PREVIEW = 2 * 1024 * 1024
/** A picture that runs code is no picture. */
const ACTIVE = /<\s*(?:script|foreignObject|iframe|object|embed|handler)\b|\son[a-z]+\s*=|(?:javascript|vbscript)\s*:|<!ENTITY/i

export interface CheckedFile {
  name: string
  bytes: Uint8Array
  picture: string | null
}

export function checkFile({ name, bytes }: { name: string; bytes: Uint8Array }): CheckedFile {
  const clean = basename(name.replaceAll('\\', '/')).replace(/[<>:"|?*\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, '-').replace(/^[. ]+|[. ]+$/g, '').slice(-120)
  const type = extname(clean).toLowerCase()
  if (!(type in TYPES)) throw new SkillError(`It made a file JAY doesn’t hand out from skills (${clean || 'without a name'}).`)
  if (bytes.length > SKILL_LIMITS.fileBytes) throw new SkillError(`${clean} is larger than ${SKILL_LIMITS.fileBytes / 1024 / 1024} MB.`)
  if (type === '.svg' && ACTIVE.test(Buffer.from(bytes).toString('utf8'))) throw new SkillError(`${clean} has code in it, so JAY doesn’t hand it out.`)
  const mime = TYPES[type]
  return { name: clean, bytes, picture: mime && bytes.length <= MOST_PREVIEW ? `data:${mime};base64,${Buffer.from(bytes).toString('base64')}` : null }
}
