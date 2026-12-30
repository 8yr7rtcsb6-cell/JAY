'use strict'
const { join } = require('node:path')
const { reachModules } = require('./modules.cjs')

/** Starts a helper process of an update, which needs the installed packages as well. */
reachModules(join(__dirname, '..'))
require(process.argv[2])
