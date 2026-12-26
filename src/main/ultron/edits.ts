import { isRecord, Refusal } from '@shared/fields'
import { ULTRON_LIMITS, whyProtected, type Edit, type Repair } from '@shared/ultron'
import type { ChangedFile } from '../../../launcher/guard.cjs'

/** What a model proposes. It is text, and stays text until it was checked and the user said yes. */
export interface Proposal {
  title: string
  explanation: string
  risk: Repair['risk']
  edits: Edit[]
  test: Repair['test']
}

export const PROPOSAL_SCHEMA = {
  type: 'object',
  required: ['title', 'explanation', 'risk', 'edits', 'test'],
  properties: {
    title: { type: 'string', description: 'What the repair does, in under ten words' },
    explanation: { type: 'string', description: 'What was wrong and why this repairs it, in plain words' },
    risk: { enum: ['low', 'medium', 'high'] },
    edits: {
      type: 'array', minItems: 1, maxItems: ULTRON_LIMITS.edits,
      items: {
        type: 'object', required: ['file', 'find', 'replace'],
        properties: { file: { type: 'string' }, find: { type: 'string', description: 'Lines copied exactly from the file. They stand there only once.' }, replace: { type: 'string' } }
      }
    },
    test: {
      anyOf: [
        { type: 'null' },
        { type: 'object', required: ['name', 'code'], properties: { name: { type: 'string', description: 'Lowercase letters and dashes' }, code: { type: 'string', description: 'A complete Vitest file that fails before the repair and passes with it' } } }
      ]
    }
  }
} as const

/**
 * Things a repair of an ordinary fault doesn't need, and an attack would. Each may stand in the new code
 * only as often as it did before. This is no sandbox: it catches the obvious, and the user sees the rest.
 */
const SUSPICIOUS: readonly { pattern: RegExp; what: string }[] = [
  { pattern: /child_process|\bexecFile\b|\bspawn(?:Sync)?\s*\(|utilityProcess/g, what: 'starts another program' },
  { pattern: /['"](?:node:)?(?:vm|worker_threads|inspector|module|cluster|repl|process)['"]/g, what: 'loads a system module that can run code' },
  { pattern: /['"](?:node:)?(?:https?|http2|net|tls|dgram|dns)(?:\/promises)?['"]|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/g, what: 'opens a connection' },
  { pattern: /\beval\b|new\s+Function|\bFunction\s*\(|\.constructor\s*[([]|import\s*\(|\brequire\b|createRequire/g, what: 'runs or loads code while JAY runs' },
  { pattern: /\b(?:rm|rmdir|unlink|truncate|rename)(?:Sync)?\s*\(/g, what: 'deletes or moves files' },
  { pattern: /process\s*\.\s*(?:env|binding|dlopen|kill|exit)|process\s*\[|globalThis\s*\[|Reflect\s*\.|window\s*\[/g, what: 'reaches into the system' },
  { pattern: /dangerouslySet|(?:inner|outer)HTML|insertAdjacent|document\s*\.\s*write|srcDoc/g, what: 'puts unchecked content into the window' },
  { pattern: /contextIsolation|nodeIntegration|webSecurity|\bsandbox\s*:|setPermissionRequestHandler|onBeforeRequest|Content-Security-Policy|rejectUnauthorized|NODE_TLS/gi, what: 'changes a protection' },
  { pattern: /safeStorage|decryptString|\bvault\b|credentials?\b|\bapiKey\b/gi, what: 'handles keys or credentials' },
  { pattern: /shell\s*\.\s*\w+|ipcMain|ipcRenderer|contextBridge/g, what: 'reaches the operating system or the window’s bridge' },
  { pattern: /@ts-(?:ignore|nocheck|expect-error)|eslint-disable|\bas any\b|:\s*any\b/g, what: 'switches off a check of the code' }
]
const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0
/** Characters that look like nothing or turn text around could hide code from whoever approves it. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/

const importsIn = (code: string): string[] => [...code.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)].map(([, name = '']) => name)
const packageOf = (name: string): string => name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')

const text = (value: unknown, name: string, most: number): string => {
  if (typeof value !== 'string' || value.length > most) throw new Refusal(`"${name}" has to be a text of at most ${most} characters`)
  return value
}

export function readProposal(value: unknown): Proposal {
  if (!isRecord(value)) throw new Refusal('The answer has to be one JSON object')
  const { risk, edits, test } = value
  if (risk !== 'low' && risk !== 'medium' && risk !== 'high') throw new Refusal('"risk" has to be "low", "medium" or "high"')
  if (!Array.isArray(edits) || edits.length === 0 || edits.length > ULTRON_LIMITS.edits) throw new Refusal(`"edits" has to be a list of 1 to ${ULTRON_LIMITS.edits} changes`)
  const read = edits.map((entry: unknown): Edit => {
    if (!isRecord(entry)) throw new Refusal('Each entry in "edits" has to have "file", "find" and "replace"')
    const file = text(entry['file'], 'file', 200).trim().replace(/^\.?\//, '')
    const why = whyProtected(file)
    if (why) throw new Refusal(`"${file}" can’t be changed by a repair: ${why}. Repair it somewhere else, or not at all`)
    const find = text(entry['find'], 'find', 20_000)
    if (find.trim() === '') throw new Refusal('"find" can’t be empty. Copy the lines that change')
    const replace = text(entry['replace'], 'replace', 20_000)
    if (find === replace) throw new Refusal(`The change in ${file} changes nothing`)
    return { file, find, replace }
  })
  if (new Set(read.map(({ file }) => file)).size > ULTRON_LIMITS.files) throw new Refusal(`A repair may change at most ${ULTRON_LIMITS.files} files`)
  const added = read.reduce((sum, { find, replace }) => sum + Math.max(0, replace.length - find.length), 0)
  if (added > ULTRON_LIMITS.added) throw new Refusal('The repair adds too much code. Change as little as possible')
  const title = text(value['title'], 'title', 300).trim()
  return {
    title: title.slice(0, 100) || 'Repair',
    explanation: text(value['explanation'], 'explanation', 5000).trim(),
    risk,
    edits: read,
    test: isRecord(test) ? { file: `tests/ultron-${text(test['name'], 'name', 200).toLowerCase().replace(/\.test\.ts$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^(?:ultron)?-+|-+$/g, '').slice(0, 40) || 'repair'}.test.ts`, code: `${text(test['code'], 'code', 12_000).trim()}\n` } : null
  }
}

const indentOf = (line: string): string => /^\s*/.exec(line)?.[0] ?? ''

/** Where `find` stands. Small models often get only the indentation wrong, and that is put right. */
function place(content: string, { file, find, replace }: Edit): Edit {
  const times = content.split(find).length - 1
  if (times === 1) return { file, find, replace }
  if (times > 1) throw new Refusal(`"find" stands ${times} times in ${file}. Copy more lines around it, so that it is there only once`)
  const [lines, wanted] = [content.split('\n'), find.replace(/^\n+|\s+$/g, '').split('\n')]
  const starts = lines.flatMap((_, start) => (wanted.every((line, offset) => lines[start + offset]?.trim() === line.trim()) ? [start] : []))
  const [start] = starts
  if (start === undefined || starts.length > 1) throw new Refusal(starts.length > 1 ? `"find" stands ${starts.length} times in ${file}. Copy more lines around it` : `"find" doesn’t stand in ${file}. Copy the lines exactly as they are in the file, without line numbers`)
  const found = lines.slice(start, start + wanted.length)
  const [is, was] = [indentOf(found[0] ?? ''), indentOf(wanted[0] ?? '')]
  // What each indentation of the model's copy is in the file.
  const known = new Map(wanted.map((line, index) => [indentOf(line), indentOf(found[index] ?? '')]))
  const shifted = replace.replace(/^\n+|\s+$/g, '').split('\n').map((line) => {
    if (line.trim() === '') return ''
    const same = known.get(indentOf(line))
    return same !== undefined ? same + line.trimStart() : is + (line.startsWith(was) ? line.slice(was.length) : line.trimStart())
  })
  return { file, find: found.join('\n'), replace: shifted.join('\n') }
}

export interface Checked {
  edits: Edit[]
  files: ChangedFile[]
}

/** Fits a proposal to the files as they are now, and refuses what has no place in a repair. */
export async function checkProposal(proposal: Proposal, read: (file: string) => Promise<string>, knownPackages: readonly string[]): Promise<Checked> {
  const files = new Map<string, { before: string; after: string }>()
  const edits: Edit[] = []
  for (const edit of proposal.edits) {
    const entry = files.get(edit.file) ?? (await read(edit.file).then((before) => ({ before, after: before }), () => { throw new Refusal(`There is no file ${edit.file}. A repair changes files that exist`) }))
    const fitted = place(entry.after, edit)
    edits.push(fitted)
    // Not a pattern: `$&` in code has to stay `$&`.
    files.set(edit.file, { before: entry.before, after: entry.after.replace(fitted.find, () => fitted.replace) })
  }
  const added = [...files].map(([file, { before, after }]) => ({ file, before, after }))
  if (proposal.test) {
    if (!/\b(?:it|test)\s*\(/.test(proposal.test.code) || !proposal.test.code.includes('expect(')) throw new Refusal('The test needs at least one it(...) with an expect(...)')
    added.push({ file: proposal.test.file, before: '', after: proposal.test.code })
  }
  for (const { file, before, after } of added) {
    if (INVISIBLE.test(after) && !INVISIBLE.test(before)) throw new Refusal(`The change in ${file} has invisible characters in it`)
    for (const { pattern, what } of SUSPICIOUS) {
      if (count(after, pattern) > count(before, pattern)) throw new Refusal(`The change in ${file} ${what}, and a repair may not add that. Repair it without`)
    }
    const old = importsIn(before)
    const strange = importsIn(after).find((name) => !old.includes(name) && !/^(?:\.|@\/|@shared\/)/.test(name) && !name.startsWith('node:') && !knownPackages.includes(packageOf(name)))
    if (strange) throw new Refusal(`The change in ${file} needs “${strange}”, which JAY doesn’t have. Use what is there`)
  }
  return { edits, files: added.map(({ file, after }) => ({ path: file, text: after })) }
}
