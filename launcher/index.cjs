'use strict'
const { app, dialog } = require('electron')
const { join } = require('node:path')
const { createGuard } = require('./guard.cjs')

/** The first thing that runs. It counts starts, repairs what it can, and only then loads JAY. */
const root = join(__dirname, '..')
const main = join(root, 'out', 'main', 'index.js')
// While developing, the build changes all the time and belongs to the developer.
const isWatched = !process.env.ELECTRON_RENDERER_URL && !app.commandLine.hasSwitch('ultron-check')

if (!isWatched || !app.requestSingleInstanceLock()) require(main)
else {
  const guard = createGuard({ folder: join(app.getPath('userData'), 'ultron'), root, canRestore: !app.isPackaged })
  try {
    if (guard.begin().safe) {
      process.env.JAY_SAFE_MODE = '1'
      app.disableHardwareAcceleration()
    }
  } catch (error) {
    // Recovery must never be the reason that JAY doesn't start.
    console.error('[jay] The launcher could not look after this start', error)
  }
  try {
    require(main)
  } catch (error) {
    console.error('[jay] JAY could not be loaded', error)
    if (guard.mayRestart()) app.relaunch()
    else if (app.isPackaged) dialog.showErrorBox('JAY can’t start', 'JAY tried a few times and stopped, so that it doesn’t go on forever. Your work is safe.\n\nInstall JAY again over this one. That replaces the program and keeps your work.')
    else dialog.showErrorBox('JAY can’t start', 'JAY tried a few times and stopped, so that it doesn’t go on forever. Your work is safe.\n\nStart it again. After three failed starts in a row it goes back to the last version that worked. If that doesn’t help, run “npm run build” in JAY’s folder.')
    app.exit(1)
  }
}
