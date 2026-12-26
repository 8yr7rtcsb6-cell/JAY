'use strict'
/**
 * Loaded before anything else while ULTRON tests a repair. Node's own permissions already limit which files
 * can be read and written. This adds what they don't cover: no other programs, and no network.
 */
const childProcess = require('node:child_process')
const dgram = require('node:dgram')
const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')
const net = require('node:net')

const options = process.env.NODE_OPTIONS ?? ''
const LOCAL = /^(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1)$/
const refuse = (what) => {
  throw Object.assign(new Error(`${what} isn’t possible while a repair is tested`), { code: 'ERR_ACCESS_DENIED' })
}

// Test runners start more of themselves. Those get the same limits, whatever they ask for.
const { spawn } = childProcess.ChildProcess.prototype
childProcess.ChildProcess.prototype.spawn = function (how) {
  const args = Array.isArray(how?.args) ? how.args : []
  if (how?.file !== process.execPath || how.shell || args.some((arg) => /^--(?:no-|allow-)/.test(arg) && !options.includes(arg))) refuse('Starting another program')
  const env = (how.envPairs ?? []).filter((pair) => !/^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE)=/i.test(pair))
  return spawn.call(this, { ...how, envPairs: [...env, `NODE_OPTIONS=${options}`, 'ELECTRON_RUN_AS_NODE=1'] })
}
for (const name of ['spawnSync', 'execSync', 'execFileSync']) childProcess[name] = () => refuse('Starting another program')

const { connect } = net.Socket.prototype
net.Socket.prototype.connect = function (...args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  const host = typeof first === 'object' && first !== null ? (first.path ? 'localhost' : (first.host ?? 'localhost')) : typeof second === 'string' ? second : 'localhost'
  if (!LOCAL.test(host)) refuse('Reaching the network')
  return connect.apply(this, args)
}
dgram.Socket.prototype.send = () => refuse('Reaching the network')

// Node switches these off together with its permissions. A test doesn't need its files to survive a power cut.
fs.fsync = (_, done) => process.nextTick(done, null)
fs.fsyncSync = () => undefined
fs.promises.open(__filename).then((handle) => {
  const prototype = Object.getPrototypeOf(handle)
  prototype.sync = async () => undefined
  prototype.datasync = async () => undefined
  return handle.close()
}, () => undefined)
syncBuiltinESMExports()
