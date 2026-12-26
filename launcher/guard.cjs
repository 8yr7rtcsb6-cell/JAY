'use strict'
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { dirname, isAbsolute, join } = require('node:path')

/**
 * Remembers whether JAY starts, and puts an earlier version back when it doesn't. It is plain code that
 * is never built and that no repair may change, because it has to work when everything else is broken.
 */

/** Starts in a row that never got as far as a working window. */
const FAILED_STARTS = 3
/** How often JAY may start itself again, and in what time. After that a person has to. */
const RESTARTS = 3
const RESTARTS_MS = 10 * 60_000
const BLANK = { starts: 0, restarts: [], trial: null, bad: [], last: null }

/** Only what a repair may touch. A list of files that was tampered with can't reach anything else. */
const isRepairable = (path) => typeof path === 'string' && !isAbsolute(path) && !path.includes('\\') && !path.split('/').includes('..') && /^(src|tests)\/./.test(path)
const isId = (id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id)

const hash = (content) => createHash('sha256').update(content).digest('hex')
const readIf = (file) => {
  try {
    return fs.readFileSync(file)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
const remove = (path) => fs.rmSync(path, { recursive: true, force: true, maxRetries: 3 })

function createGuard({ folder, root, canRestore, now = Date.now }) {
  const file = join(folder, 'launch.json')
  const out = join(root, 'out')
  const kept = (name) => join(folder, 'versions', name)
  const backupOf = (id) => {
    if (!isId(id)) throw new Error('Not a repair')
    return join(folder, 'backups', id)
  }

  const read = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      return {
        starts: Number.isSafeInteger(saved.starts) ? saved.starts : 0,
        restarts: Array.isArray(saved.restarts) ? saved.restarts.filter((at) => typeof at === 'number') : [],
        trial: saved.trial && isId(saved.trial.repair) ? { repair: saved.trial.repair, since: Number(saved.trial.since) || 0, starts: Number(saved.trial.starts) || 0 } : null,
        bad: Array.isArray(saved.bad) ? saved.bad.filter((build) => typeof build === 'string').slice(-10) : [],
        last: saved.last && typeof saved.last.what === 'string' ? saved.last : null
      }
    } catch {
      // Missing or damaged. Counting from zero is always safe.
      return structuredClone(BLANK)
    }
  }
  const write = (state) => {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
  }
  const change = (patch) => {
    const next = { ...read(), ...patch }
    write(next)
    return next
  }

  /** What tells one build from another. The page names its files by their content, so these are enough. */
  const buildOf = (dir) => {
    const parts = ['main/index.js', 'preload/index.js', 'renderer/index.html'].map((name) => readIf(join(dir, name)))
    return parts.includes(null) ? null : hash(parts.map(hash).join())
  }
  const version = (name) => {
    try {
      const { build, at } = JSON.parse(fs.readFileSync(join(kept(name), 'about.json'), 'utf8'))
      return buildOf(join(kept(name), 'out')) === build ? { name, build, at } : null
    } catch {
      return null
    }
  }
  const versions = () => ['good', 'earlier'].flatMap((name) => version(name) ?? [])

  /** The old build stays whole until the new one is complete. */
  const swapBuild = (from) => {
    const [next, old] = [join(root, '.ultron-next'), join(root, '.ultron-old')]
    remove(next)
    fs.cpSync(from, next, { recursive: true })
    remove(old)
    const had = fs.existsSync(out)
    if (had) fs.renameSync(out, old)
    try {
      fs.renameSync(next, out)
    } catch (error) {
      if (had) fs.renameSync(old, out)
      throw error
    }
    remove(old)
  }

  /** Keeps the build that runs now as the last one known to work, and the one before it. */
  const keepGood = () => {
    if (!canRestore) return
    const build = buildOf(out)
    if (!build || version('good')?.build === build) return
    const next = kept('next')
    remove(next)
    fs.mkdirSync(next, { recursive: true, mode: 0o700 })
    fs.cpSync(out, join(next, 'out'), { recursive: true })
    fs.writeFileSync(join(next, 'about.json'), JSON.stringify({ build, at: now() }))
    if (version('good')) {
      remove(kept('earlier'))
      fs.renameSync(kept('good'), kept('earlier'))
    } else remove(kept('good'))
    fs.renameSync(next, kept('good'))
  }

  /** The newest working version that isn't the one in use, or one that already failed. */
  const candidate = (bad = []) => {
    const current = buildOf(out)
    return canRestore ? (versions().find(({ build }) => build !== current && !bad.includes(build)) ?? null) : null
  }

  /** Files that were changed since the repair stay as they are, and are named. */
  const undo = (id) => {
    const from = backupOf(id)
    const { files, build } = JSON.parse(fs.readFileSync(join(from, 'about.json'), 'utf8'))
    const left = []
    for (const { path, before, after } of files) {
      if (!isRepairable(path)) throw new Error('Not a file of a repair')
      const target = join(root, path)
      const content = readIf(target)
      const current = content && hash(content)
      if (current === before) continue
      if (current !== after) left.push(path)
      else if (before === null) remove(target)
      else {
        fs.copyFileSync(join(from, 'files', path), `${target}.ultron`)
        fs.renameSync(`${target}.ultron`, target)
      }
    }
    // A build from later on isn't this repair's any more.
    if (fs.existsSync(join(from, 'out')) && buildOf(out) !== buildOf(join(from, 'out')) && (build === null || buildOf(out) === build || buildOf(out) === null)) swapBuild(join(from, 'out'))
    return left
  }

  return {
    state: read,
    versions,
    candidate: () => candidate(),
    buildNow: () => buildOf(out),
    keepGood,

    /** Called once for each start, before anything of JAY is loaded. */
    begin() {
      const state = read()
      state.starts += 1
      let safe = false
      if (state.trial) {
        state.trial.starts += 1
        if (state.trial.starts > 1 && canRestore) {
          const { repair } = state.trial
          state.trial = null
          state.starts = 1
          try {
            state.last = { what: 'undone', at: now(), repair, left: undo(repair) }
          } catch (error) {
            // A folder that can't be written, or a backup that is gone. Trying it at every start wouldn't help.
            console.error('[jay] A repair could not be undone', error)
            safe = true
            state.last = { what: 'safe', at: now() }
          }
        }
      } else if (state.starts > FAILED_STARTS) {
        const current = buildOf(out)
        const bad = current ? [...state.bad, current] : state.bad
        let to = candidate(bad)
        try {
          if (to) swapBuild(join(kept(to.name), 'out'))
        } catch (error) {
          console.error('[jay] The earlier version could not be put back', error)
          to = null
        }
        if (to) {
          state.bad = bad
          state.starts = 1
          state.last = { what: 'restored', at: now(), from: to.at }
        } else {
          safe = true
          state.last = { what: 'safe', at: now() }
        }
      }
      write(state)
      return { safe, last: state.last }
    },
    /** The window is there and has worked for a while. */
    healthy() {
      const { trial } = change({ starts: 0, bad: [] })
      if (!trial) keepGood()
    },
    /** JAY ended on purpose, so this start doesn't count against it. */
    ended() {
      const { trial } = read()
      change({ starts: 0, trial: trial && { ...trial, starts: 0 } })
    },
    mayRestart() {
      const { restarts } = read()
      const recent = restarts.filter((at) => now() - at < RESTARTS_MS)
      if (recent.length >= RESTARTS) return false
      change({ restarts: [...recent, now()] })
      return true
    },
    restartsLeft: () => RESTARTS - read().restarts.filter((at) => now() - at < RESTARTS_MS).length,
    seen: () => void change({ last: null }),

    /** Copies everything a repair is about to change. `files` say how they will be afterwards. */
    backUp(id, files, nextBuild) {
      const to = backupOf(id)
      remove(to)
      fs.mkdirSync(join(to, 'files'), { recursive: true, mode: 0o700 })
      const about = files.map(({ path, text }) => {
        if (!isRepairable(path)) throw new Error('Not a file a repair may change')
        const before = readIf(join(root, path))
        if (before) {
          fs.mkdirSync(dirname(join(to, 'files', path)), { recursive: true })
          fs.writeFileSync(join(to, 'files', path), before)
        }
        return { path, before: before && hash(before), after: hash(Buffer.from(text, 'utf8')) }
      })
      if (canRestore && buildOf(out)) fs.cpSync(out, join(to, 'out'), { recursive: true })
      fs.writeFileSync(join(to, 'about.json'), JSON.stringify({ files: about, build: nextBuild && buildOf(nextBuild) }))
    },
    hasBackup: (id) => fs.existsSync(join(backupOf(id), 'about.json')),
    dropBackup: (id) => remove(backupOf(id)),
    /** Puts a tested repair in place. The backup has to be there first. */
    install(id, files, nextBuild) {
      if (!fs.existsSync(join(backupOf(id), 'about.json'))) throw new Error('No backup')
      change({ trial: { repair: id, since: now(), starts: 0 } })
      for (const { path, text } of files) {
        const target = join(root, path)
        fs.mkdirSync(dirname(target), { recursive: true })
        fs.writeFileSync(`${target}.ultron`, text)
        fs.renameSync(`${target}.ultron`, target)
      }
      swapBuild(nextBuild)
    },
    undo(id) {
      const left = undo(id)
      const { trial } = read()
      if (trial?.repair === id) change({ trial: null })
      return left
    },
    /** The repair has proven itself. */
    endTrial() {
      change({ trial: null })
      keepGood()
    },
    /** Goes back by hand. Returns when that version last worked, or null when there is none. */
    restore() {
      const to = candidate()
      if (!to) return null
      swapBuild(join(kept(to.name), 'out'))
      change({ last: { what: 'restored', at: now(), from: to.at } })
      return to.at
    }
  }
}

module.exports = { createGuard, isRepairable, hash, FAILED_STARTS, RESTARTS }
