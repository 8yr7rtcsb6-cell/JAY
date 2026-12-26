/**
 * What a skill finds inside the sandbox. QuickJS has the language and nothing else, so the few things
 * people expect from a browser are made here. `host` answers at once, `ask` with a promise, and
 * `file` takes bytes out. Skill code never gets hold of the three.
 */
export const PRELUDE = String.raw`(function (host, ask, file) {
'use strict'
const G = globalThis
const { parse, stringify } = JSON
const say = (name, value) => { const answer = parse(host(name, stringify(value === undefined ? null : value))); if (answer.error) throw new Error(answer.error); return answer.value }
const request = async (name, value) => { const answer = parse(await ask(name, stringify(value))); if (answer.error) throw new Error(answer.error); return answer.value }
G.self = G.global = G

const show = (value) => { if (typeof value === 'string') return value; if (value instanceof Error) return value.name + ': ' + value.message; try { return stringify(value) ?? String(value) } catch { return String(value) } }
G.console = {}
for (const name of ['log', 'info', 'warn', 'error', 'debug']) G.console[name] = (...all) => say('log', all.map(show).join(' ').slice(0, 2000))

const timers = new Map(); let nextTimer = 1
G.setTimeout = (run, ms = 0, ...all) => { const id = nextTimer++; timers.set(id, true); request('wait', Math.min(Math.max(Number(ms) || 0, 0), 60000)).then(() => { if (timers.delete(id)) run(...all) }); return id }
G.clearTimeout = G.clearInterval = (id) => { timers.delete(id) }
G.setInterval = (run, ms, ...all) => { const id = nextTimer++; timers.set(id, true); const again = () => request('wait', Math.max(Number(ms) || 0, 1)).then(() => { if (timers.has(id)) { run(...all); again() } }); again(); return id }
G.queueMicrotask = (run) => void Promise.resolve().then(run)

G.TextEncoder = class { get encoding() { return 'utf-8' } encode(text = '') {
  const out = []
  for (const char of String(text)) { let c = char.codePointAt(0); if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd
    if (c < 0x80) out.push(c); else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63); else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63); else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63) }
  return Uint8Array.from(out) } }
G.TextDecoder = class { constructor(label = 'utf-8') { this.encoding = String(label).toLowerCase() } decode(data) {
  if (!data) return ''
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  const parts = []; let text = []
  const put = (c) => { text.push(c); if (text.length > 4000) { parts.push(String.fromCodePoint(...text)); text = [] } }
  if (/^(latin1|iso-8859-1|windows-1252|ascii|us-ascii)$/.test(this.encoding)) for (const c of b) put(c)
  else for (let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0; i < b.length;) { const c = b[i++]
    const more = c < 0x80 ? 0 : c >= 0xc2 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xf0 && c < 0xf5 ? 3 : -1
    if (more === 0) { put(c); continue } if (more < 0) { put(0xfffd); continue }
    let point = c & (0x3f >> more), k = 0
    while (k < more && (b[i] & 0xc0) === 0x80) { point = point << 6 | b[i++] & 63; k++ }
    put(k < more || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff) ? 0xfffd : point) }
  return parts.join('') + String.fromCodePoint(...text) } }

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const VALUE = new Uint8Array(256).fill(255); for (let i = 0; i < 64; i++) VALUE[LETTERS.charCodeAt(i)] = i
const toBase64 = (b) => { const out = []; let line = ''
  for (let i = 0; i < b.length; i += 3) { const n = b[i] << 16 | (b[i + 1] ?? 0) << 8 | (b[i + 2] ?? 0); line += LETTERS[n >> 18] + LETTERS[n >> 12 & 63] + (i + 1 < b.length ? LETTERS[n >> 6 & 63] : '=') + (i + 2 < b.length ? LETTERS[n & 63] : '='); if (line.length > 8000) { out.push(line); line = '' } }
  return out.join('') + line }
const fromBase64 = (text) => { const clean = String(text).replace(/[\s=]+/g, ''); const out = new Uint8Array(clean.length * 3 >> 2); let n = 0, bits = 0, at = 0
  for (let i = 0; i < clean.length; i++) { const v = VALUE[clean.charCodeAt(i)]; if (v === 255 || v === undefined) throw new Error('This is not valid base64'); n = (n << 6 | v) & 0xffffff; bits += 6; if (bits >= 8) { bits -= 8; out[at++] = n >> bits & 255 } }
  return out }
G.btoa = (text) => toBase64(Uint8Array.from(String(text), (char) => { const c = char.charCodeAt(0); if (c > 255) throw new Error('btoa only takes characters up to 255. Use TextEncoder first.'); return c }))
G.atob = (text) => { const b = fromBase64(text); let out = ''; for (const c of b) out += String.fromCharCode(c); return out }

G.crypto = { getRandomValues: (list) => { const b = new Uint8Array(list.buffer, list.byteOffset, list.byteLength); b.set(fromBase64(say('random', b.length))); return list }, randomUUID: () => say('uuid') }
G.structuredClone = (value) => { const seen = new Map(); const copy = (v) => { if (typeof v === 'function') throw new Error('A function can not be cloned'); if (typeof v !== 'object' || v === null) return v; if (seen.has(v)) return seen.get(v)
  if (v instanceof Date) return new Date(v); if (v instanceof RegExp) return new RegExp(v); if (ArrayBuffer.isView(v)) return v.slice(); if (v instanceof ArrayBuffer) return v.slice(0)
  if (v instanceof Map) { const m = new Map(); seen.set(v, m); for (const [a, b] of v) m.set(copy(a), copy(b)); return m } if (v instanceof Set) { const s = new Set(); seen.set(v, s); for (const a of v) s.add(copy(a)); return s }
  const out = Array.isArray(v) ? [] : {}; seen.set(v, out); for (const key of Object.keys(v)) out[key] = copy(v[key]); return out }; return copy(value) }

G.URLSearchParams = class {
  #list = []; #change
  constructor(init = '', change) { this.#change = change
    if (typeof init === 'string') for (const part of init.replace(/^\?/, '').split('&')) { if (!part) continue; const [a, ...b] = part.split('='); const read = (t) => { try { return decodeURIComponent(t.replace(/\+/g, ' ')) } catch { return t } }; this.#list.push([read(a), read(b.join('='))]) }
    else for (const [a, b] of typeof init[Symbol.iterator] === 'function' ? init : Object.entries(init)) this.#list.push([String(a), String(b)]) }
  #changed() { this.#change?.(this.toString()) }
  get(name) { return this.#list.find(([a]) => a === name)?.[1] ?? null } getAll(name) { return this.#list.filter(([a]) => a === name).map(([, b]) => b) } has(name) { return this.#list.some(([a]) => a === name) }
  append(a, b) { this.#list.push([String(a), String(b)]); this.#changed() } delete(name) { this.#list = this.#list.filter(([a]) => a !== name); this.#changed() }
  set(a, b) { const i = this.#list.findIndex(([n]) => n === a); if (i < 0) this.#list.push([String(a), String(b)]); else { this.#list = this.#list.filter(([n], j) => n !== a || j === i); this.#list.find(([n]) => n === a)[1] = String(b) } this.#changed() }
  sort() { this.#list.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0); this.#changed() } forEach(run) { for (const [a, b] of this.#list) run(b, a, this) }
  entries() { return this.#list[Symbol.iterator]() } keys() { return this.#list.map(([a]) => a)[Symbol.iterator]() } values() { return this.#list.map(([, b]) => b)[Symbol.iterator]() } [Symbol.iterator]() { return this.entries() }
  toString() { const write = (t) => encodeURIComponent(t).replace(/%20/g, '+'); return this.#list.map(([a, b]) => write(a) + '=' + write(b)).join('&') } }
G.URL = class {
  #parts; #params
  constructor(url, base) { this.#take(say('url', [String(url), base === undefined ? null : String(base)])) }
  #take(parts) { this.#parts = parts; this.#params = new G.URLSearchParams(parts.search, (text) => { this.#parts = say('url-set', [this.#parts.href, 'search', text]) }) }
  get searchParams() { return this.#params } toString() { return this.href } toJSON() { return this.href }
  static canParse(url, base) { try { new G.URL(url, base); return true } catch { return false } }
  static { for (const name of ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'username', 'password', 'origin']) Object.defineProperty(this.prototype, name, { get() { return this.#parts[name] }, set(value) { if (name !== 'origin') this.#take(say('url-set', [this.#parts.href, name, String(value)])) } }) } }

const format = (kind, value, locales, options) => say('format', [kind, value, locales ?? null, options ?? null])
G.Intl = {
  NumberFormat: class { constructor(l, o) { this.l = l; this.o = o; this.format = (n) => format('number', String(n), l, o) } },
  DateTimeFormat: class { constructor(l, o) { this.l = l; this.o = o; this.format = (d = new Date()) => format('date', +d, l, o) } resolvedOptions() { return { locale: 'en-US', timeZone: say('zone') } } },
  ListFormat: class { constructor(l, o) { this.format = (list) => format('list', [...list], l, o) } },
  RelativeTimeFormat: class { constructor(l, o) { this.format = (n, unit) => format('relative', [n, unit], l, o) } },
  PluralRules: class { constructor(l, o) { this.select = (n) => format('plural', n, l, o) } }
}
const add = (proto, name, value) => Object.defineProperty(proto, name, { value, writable: true, configurable: true })
add(Number.prototype, 'toLocaleString', function (l, o) { return format('number', String(this), l, o) })
add(BigInt.prototype, 'toLocaleString', function (l, o) { return format('number', String(this), l, o) })
add(Date.prototype, 'toLocaleString', function (l, o) { return format('date', +this, l, o ?? { dateStyle: 'short', timeStyle: 'medium' }) })
add(Date.prototype, 'toLocaleDateString', function (l, o) { return format('date', +this, l, o) })
add(Date.prototype, 'toLocaleTimeString', function (l, o) { return format('date', +this, l, { ...(o ?? { timeStyle: 'medium' }), ...(o && !('hour' in o) && !('minute' in o) && !('second' in o) && !('timeStyle' in o) ? { hour: 'numeric', minute: '2-digit', second: '2-digit' } : {}) }) })

const bytesOf = (value) => value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new TextEncoder().encode(typeof value === 'string' ? value : stringify(value, null, 2))
const answerOf = ({ status, type, body }) => { const bytes = typeof body === 'string' ? fromBase64(body) : body
  return { ok: status >= 200 && status < 300, status, headers: { get: (name) => String(name).toLowerCase() === 'content-type' ? type : null }, bytes: async () => bytes, arrayBuffer: async () => bytes.slice().buffer, text: async () => new TextDecoder().decode(bytes), json: async () => { const text = new TextDecoder().decode(bytes); try { return parse(text) } catch { throw new Error('The website did not answer with JSON, but with: ' + text.slice(0, 80)) } } } }

const clean = (result) => {
  if (result === undefined || result === null) throw new Error('run() returned nothing. It has to return a text, or { text, files }.')
  if (typeof result !== 'object') return { text: String(result), files: [] }
  const { text = '', files = [] } = result
  if (typeof text !== 'string') throw new Error('"text" in the result of run() has to be a string, not ' + (Array.isArray(text) ? 'a list' : typeof text))
  if (!Array.isArray(files)) throw new Error('"files" in the result of run() has to be a list')
  if (!('text' in result) && !('files' in result)) throw new Error('run() has to return a text, or an object with "text" and "files", not ' + stringify(result).slice(0, 80))
  const all = files.map((entry) => { const content = entry?.content ?? entry?.data ?? entry?.bytes; if (typeof entry?.name !== 'string' || content === undefined) throw new Error('Every file needs a "name" and "content"'); return { name: entry.name, content } })
  if (!text.trim() && all.length === 0) throw new Error('run() returned an empty text and no files')
  return { text, files: all }
}

/** What the skill gets as its second argument. */
const tools = (web, saved) => { let kept = saved, changed = false
  const jay = Object.freeze({
    fetch: async (url, { method = 'GET', headers = {}, body } = {}) => web({ url: String(url), method: String(method).toUpperCase(), headers, body: body === undefined ? null : toBase64(bytesOf(body)) }),
    load: async () => structuredClone(kept ?? null),
    save: async (value) => { const text = stringify(value); if (text === undefined) throw new Error('This can not be saved'); if (text.length > 100000) throw new Error('A skill can keep at most 100,000 characters'); kept = parse(text); changed = true }
  })
  return { jay, kept: () => changed ? { value: kept } : null } }
const realWeb = async (options) => answerOf(await request('web', options))
G.fetch = async (url, options) => tools(realWeb, null).jay.fetch(url, options)

/** Prepared answers for tests, so they never touch the internet. */
const fakeWeb = (web = {}) => async ({ url }) => {
  const known = Object.keys(web).filter((entry) => url === entry || url.startsWith(entry)).sort((a, b) => b.length - a.length)[0]
  if (known === undefined) throw new Error('This test has no prepared answer for ' + url)
  const entry = typeof web[known] === 'function' ? web[known](url) : web[known]
  const full = entry !== null && typeof entry === 'object' && !Array.isArray(entry) && 'status' in entry && 'body' in entry
  const body = full ? entry.body : entry
  return answerOf({ status: full ? entry.status : 200, type: typeof body === 'string' ? 'text/plain' : 'application/json', body: body instanceof Uint8Array ? body : new TextEncoder().encode(typeof body === 'string' ? body : stringify(body)) }) }

let skill = null
const useSkill = async (input = {}, { web, saved = null, fetch } = {}) => {
  if (typeof skill !== 'function') throw new Error('skill.js has to have "export default async function run(input, jay)"')
  const { jay, kept } = tools(fakeWeb(web), saved)
  const files = {}
  for (const [name, value] of Object.entries(input)) files[name] = value && typeof value === 'object' && 'name' in value ? givenFile(value.name, bytesOf(value.bytes ?? value.text ?? value.content ?? '')) : value
  const result = clean(await skill(files, typeof fetch === 'function' ? { ...jay, fetch } : jay))
  return { ...result, files: result.files.map((entry) => ({ ...entry, text: typeof entry.content === 'string' ? entry.content : new TextDecoder().decode(bytesOf(entry.content)), bytes: bytesOf(entry.content) })), saved: kept()?.value ?? saved }
}
const givenFile = (name, bytes) => ({ name, bytes, size: bytes.length, get text() { return new TextDecoder().decode(bytes) } })

const same = (a, b) => { if (Object.is(a, b)) return true; if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false; if (a instanceof Date && b instanceof Date) return +a === +b
  if (Array.isArray(a) !== Array.isArray(b)) return false; const x = Object.keys(a).filter((key) => a[key] !== undefined), y = Object.keys(b).filter((key) => b[key] !== undefined); return x.length === y.length && x.every((key) => same(a[key], b[key])) }
const tell = (value) => { const text = show(value) ?? 'undefined'; return text.length > 300 ? text.slice(0, 300) + '…' : typeof value === 'string' ? stringify(text) : text }
let checks = 0
const must = (good, message) => { checks++; if (!good) throw new Error(message) }
const caught = async (work) => { try { await (typeof work === 'function' ? work() : work) } catch (error) { return error } return null }
const assert = (value, message) => must(value, message ?? 'Expected something true, got ' + tell(value))
Object.assign(assert, { ok: assert, fail: (message) => must(false, message ?? 'Failed'),
  equal: (a, b, m) => must(Object.is(a, b) || a == b, m ?? 'Expected ' + tell(b) + ', got ' + tell(a)), notEqual: (a, b, m) => must(a != b, m ?? 'Expected something other than ' + tell(b)),
  deepEqual: (a, b, m) => must(same(a, b), m ?? 'Expected ' + tell(b) + ', got ' + tell(a)), match: (a, b, m) => must(b.test(a), m ?? 'Expected something like ' + b + ', got ' + tell(a)), includes: (a, b, m) => must(a?.includes?.(b), m ?? 'Expected ' + tell(b) + ' in ' + tell(a)),
  throws: async (work, m) => must(await caught(work), typeof m === 'string' ? m : 'Expected an error, but there was none'), rejects: async (work, m) => must(await caught(work), typeof m === 'string' ? m : 'Expected an error, but there was none') })
assert.strictEqual = (a, b, m) => must(Object.is(a, b), m ?? 'Expected ' + tell(b) + ', got ' + tell(a)); assert.deepStrictEqual = assert.deepEqual; assert.notStrictEqual = assert.notEqual
const expect = (value) => { const make = (not) => { const check = (good, wanted) => must(good !== not, 'Expected ' + tell(value) + (not ? ' not ' : ' ') + wanted); return {
  toBe: (b) => check(Object.is(value, b), 'to be ' + tell(b)), toEqual: (b) => check(same(value, b), 'to equal ' + tell(b)), toStrictEqual: (b) => check(same(value, b), 'to equal ' + tell(b)),
  toContain: (b) => check(Boolean(value?.includes?.(b)), 'to contain ' + tell(b)), toMatch: (b) => check(typeof b === 'string' ? String(value).includes(b) : b.test(value), 'to match ' + b), toHaveLength: (b) => check(value?.length === b, 'to have length ' + b),
  toBeTruthy: () => check(Boolean(value), 'to be true'), toBeFalsy: () => check(!value, 'to be false'), toBeNull: () => check(value === null, 'to be null'), toBeUndefined: () => check(value === undefined, 'to be undefined'), toBeDefined: () => check(value !== undefined, 'to be defined'),
  toBeGreaterThan: (b) => check(value > b, 'to be greater than ' + b), toBeGreaterThanOrEqual: (b) => check(value >= b, 'to be at least ' + b), toBeLessThan: (b) => check(value < b, 'to be less than ' + b), toBeLessThanOrEqual: (b) => check(value <= b, 'to be at most ' + b),
  toBeCloseTo: (b, digits = 2) => check(Math.abs(value - b) < 10 ** -digits / 2, 'to be close to ' + b), toBeInstanceOf: (b) => check(value instanceof b, 'to be a ' + b.name), toHaveProperty: (b) => check(value !== null && value !== undefined && b in Object(value), 'to have ' + b),
  toThrow: async (part) => { const error = await caught(value); check(Boolean(error) && (part === undefined || (part instanceof RegExp ? part.test(error.message) : String(error.message).includes(part))), 'to fail' + (part ? ' with ' + part : '') + (error ? ', but it said ' + tell(error.message) : '')) } } }
  const plain = make(false); plain.not = make(true)
  const later = (not) => Object.fromEntries(Object.keys(make(false)).filter((name) => name !== 'not').map((name) => [name, async (...all) => { const now = expect(await value); return (not ? now.not : now)[name](...all) }]))
  plain.rejects = { toThrow: (...all) => expect(typeof value === 'function' ? value : () => value).toThrow(...all) }; plain.resolves = { ...later(false), not: later(true) }
  return plain }

const tests = []; let inside = ''
const test = (name, run) => { tests.push({ name: inside + String(name).slice(0, 200), run }) }
const problem = (error) => error instanceof Error ? { message: (error.name === 'Error' ? '' : error.name + ': ') + error.message, stack: String(error.stack ?? '') } : { message: show(error), stack: '' }

return {
  openTests: () => { G.test = G.it = test; G.describe = (name, run) => { const before = inside; inside += name + ', '; run(); inside = before }; G.assert = assert; G.expect = expect; G.use = useSkill; G.equal = assert.equal; G.ok = assert },
  start: (mode, json, buffers) => {
    const given = parse(json)
    skill = G.__skill?.default ?? null
    const work = async () => {
      if (typeof skill !== 'function') throw new Error('skill.js has to have "export default async function run(input, jay)"')
      if (mode === 'tests') {
        const results = []
        for (const { name, run } of tests) { const before = checks; try { await run(); if (checks === before) throw new Error('This test checks nothing') ; results.push({ name, ok: true }) } catch (error) { results.push({ name, ok: false, ...problem(error) }) } }
        return { results }
      }
      const input = { ...given.input }
      for (const [name, index] of Object.entries(given.files)) input[name] = givenFile(given.names[name], new Uint8Array(buffers[index]))
      const { jay, kept } = tools(realWeb, given.saved)
      const { text, files } = clean(await skill(input, jay))
      for (const { name, content } of files) { const b = bytesOf(content); file(name, b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) }
      return { text, saved: kept() }
    }
    work().then((value) => host('done', stringify({ ok: true, value })), (error) => host('done', stringify({ ok: false, ...problem(error) })))
  }
}
})`
