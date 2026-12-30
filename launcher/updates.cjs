'use strict'
const { createHash, createPublicKey, verify } = require('node:crypto')
const fs = require('node:fs')
const { join } = require('node:path')

/**
 * Newer versions of JAY's own code, in the user's folder. The installed program stays as it is, so there is
 * always a version to go back to. Nothing in here is used before JAY's signature and the files were checked,
 * at every start.
 */

/** Starts in a row that may fail before JAY goes back: a new version, and one that has worked before. */
const NEW_TRIES = 2
const TRIES = 3
/** Of everything together, so that a wrong list can't fill the disk. */
const MOST_BYTES = 200 * 1024 * 1024
const MOST_FILES = 2000
/** So a signature for something else is never one for an update. */
const PURPOSE = 'JAY update 1\n'
const BLANK = { use: null, earlier: null, starts: 0, proven: false, bad: [], last: null }

const hash = (content) => createHash('sha256').update(content).digest('hex')
const remove = (path) => fs.rmSync(path, { recursive: true, force: true, maxRetries: 3 })
const isVersion = (value) => typeof value === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value)
const isSum = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const isSize = (value) => Number.isSafeInteger(value) && value >= 0 && value <= MOST_BYTES
/** Only inside `out`, and no name that means something else on one of the systems. */
const isPath = (value) => typeof value === 'string' && value.length < 200 && /^out(?:\/[\w@-][\w.@-]*)+$/.test(value) && !/\.(?:\/|$)/.test(value)

function isNewer(version, than) {
  const [a, b] = [version, than].map((text) => text.split('.').map(Number))
  const at = a.findIndex((number, index) => number !== b[index])
  return at !== -1 && a[at] > b[at]
}

/** Checks the signature, then the shape. Throws for anything that isn't an update made by JAY's own key. */
function openRelease(text, key) {
  const { signed, signature } = JSON.parse(text)
  if (typeof signed !== 'string' || typeof signature !== 'string' || !key) throw new Error('Not a signed update')
  const known = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' })
  if (known.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(PURPOSE + signed), known, Buffer.from(signature, 'base64'))) throw new Error('The signature is not JAY’s')
  const { version, base, at, notes, parts } = JSON.parse(signed)
  if (!isVersion(version) || !isSum(base) || typeof at !== 'number' || typeof notes !== 'string' || !Array.isArray(parts)) throw new Error('Not a complete update')
  const names = new Set()
  let total = 0
  const read = parts.map(({ name, size, sha256, files }) => {
    if (typeof name !== 'string' || !/^[\w-]{1,80}\.br$/.test(name) || !isSize(size) || !isSum(sha256) || !Array.isArray(files)) throw new Error('Not a part of an update')
    return {
      name, size, sha256,
      files: files.map((file) => {
        // Windows and macOS don't tell capitals apart.
        if (!isPath(file.path) || !isSize(file.size) || !isSum(file.sha256) || names.has(file.path.toLowerCase())) throw new Error('Not a file of an update')
        names.add(file.path.toLowerCase())
        total += file.size
        return { path: file.path, size: file.size, sha256: file.sha256 }
      })
    }
  })
  if (total > MOST_BYTES || names.size > MOST_FILES || !names.has('out/main/index.js') || !names.has('out/preload/index.js')) throw new Error('Not a complete update')
  return { version, base, at, notes: notes.slice(0, 4000), parts: read }
}

/** `installed` says what the program itself is: its version, and `base`, which stands for everything an update can't change. */
function createUpdates({ folder, installed, key, now = Date.now }) {
  const file = join(folder, 'state.json')
  const placeOf = (version) => {
    if (!isVersion(version)) throw new Error('Not a version')
    return join(folder, version)
  }
  const read = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      return {
        use: isVersion(saved.use) ? saved.use : null,
        earlier: isVersion(saved.earlier) ? saved.earlier : null,
        starts: Number.isSafeInteger(saved.starts) ? saved.starts : 0,
        proven: saved.proven === true,
        bad: Array.isArray(saved.bad) ? saved.bad.filter(isVersion).slice(-10) : [],
        last: saved.last && isVersion(saved.last.from) && isVersion(saved.last.to) ? { from: saved.last.from, to: saved.last.to, at: Number(saved.last.at) || 0 } : null
      }
    } catch {
      // Missing or damaged. The installed version always works.
      return structuredClone(BLANK)
    }
  }
  const write = (state) => {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
  }

  /** What lies in the folder of a version, or null when it doesn't fit this program. Files are checked as far as `check` says. */
  const open = (version, check) => {
    try {
      const root = placeOf(version)
      const release = openRelease(fs.readFileSync(join(root, 'update.json'), 'utf8'), key)
      if (release.version !== version || release.base !== installed.base || !isNewer(version, installed.version)) return null
      const sums = new Map(release.parts.flatMap(({ files }) => files.map(({ path, sha256 }) => [path, sha256])))
      for (const [path, sum] of sums) if (check(path) && hash(fs.readFileSync(join(root, path))) !== sum) return null
      return { version, root, sums }
    } catch {
      return null
    }
  }
  /** The window's files are checked when it asks for them, so that a start doesn't wait for them. */
  const runs = (path) => !path.startsWith('out/renderer/')
  const goBack = (state) => {
    const from = state.use
    const to = state.earlier !== null && !state.bad.includes(state.earlier) && open(state.earlier, runs) ? state.earlier : null
    // It worked before, so it gets as many tries as any other.
    return { ...state, use: to, earlier: null, starts: 0, proven: to !== null, bad: [...state.bad, from], last: { from, to: to ?? installed.version, at: now() } }
  }

  return {
    state: read,
    /** Called once for each start. Says what to load, or null for the installed version. */
    begin() {
      let state = read()
      if (state.use === null) return null
      // Somebody installed a newer JAY over it.
      if (!isNewer(state.use, installed.version)) {
        write({ ...structuredClone(BLANK), bad: state.bad })
        return null
      }
      if (state.starts >= (state.proven ? TRIES : NEW_TRIES)) state = goBack(state)
      let found = state.use && open(state.use, runs)
      while (state.use !== null && !found) {
        state = goBack(state)
        found = state.use && open(state.use, runs)
      }
      if (found) state.starts += 1
      write(state)
      return found
    },
    /** The version these files belong to, with their checksums, or null for the installed one. */
    running: (root) => {
      const { use } = read()
      return use !== null && root === placeOf(use) ? open(use, () => false) : null
    },
    /** The window is there and has worked for a while. */
    healthy() {
      const state = read()
      if (state.use !== null) write({ ...state, starts: 0, proven: true })
      if (!fs.existsSync(folder)) return
      for (const name of fs.readdirSync(folder)) {
        // What is ready to be used next stays.
        if (isVersion(name) && name !== state.use && name !== state.earlier && (state.bad.includes(name) || !isNewer(name, state.use ?? installed.version))) remove(join(folder, name))
      }
    },
    /** JAY ended on purpose, so this start doesn't count against it. */
    ended() {
      const state = read()
      if (state.use !== null && state.starts > 0) write({ ...state, starts: 0 })
    },
    place: placeOf,
    /** Whether all of a version is there. */
    isWhole: (version) => open(version, () => true) !== null,
    /** The next start uses it. */
    use(version) {
      if (!open(version, () => true)) throw new Error('This update is not complete')
      const state = read()
      write({ ...state, use: version, earlier: state.use, starts: 0, proven: false, last: null })
    },
    /** By hand, when something is wrong with it. */
    back() {
      const state = read()
      if (state.use !== null) write(goBack(state))
    },
    canGoBack: () => read().use !== null,
    seen: () => write({ ...read(), last: null })
  }
}

module.exports = { createUpdates, openRelease, isNewer, hash, PURPOSE, NEW_TRIES, TRIES, MOST_BYTES }
