'use strict'
const Module = require('node:module')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

/** A package by its name, not a path, an address or something of the file's own. */
const isPackage = (name) => !/^(?:[./\\#]|[a-z]+:)/i.test(name)

/**
 * An update holds only JAY's own code and lies outside of the installed program. This lets it use the
 * packages that came with the program. What is found the usual way still comes first.
 */
function reachModules(root) {
  const from = join(root, 'package.json')
  const parent = { id: from, filename: from, paths: Module._nodeModulePaths(root) }
  const usual = Module._resolveFilename
  Module._resolveFilename = function (name, asker, isMain, options) {
    try {
      return usual.call(this, name, asker, isMain, options)
    } catch (error) {
      if (!isPackage(name)) throw error
      return usual.call(this, name, parent, isMain)
    }
  }
  // `import()` takes another way than `require`.
  Module.registerHooks({
    resolve(name, context, next) {
      if (!isPackage(name) || context.conditions.includes('require')) return next(name, context)
      try {
        return next(name, context)
      } catch {
        return next(name, { ...context, parentURL: pathToFileURL(from).href })
      }
    }
  })
}

module.exports = { reachModules }
