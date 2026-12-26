import type { BrowserWindow } from 'electron'
import { app } from 'electron'
import type { Recorder } from './recorder'

const STORM = 5
const STORM_MS = 60_000

const textOf = (value: unknown): string => (value instanceof Error ? `${value.name}: ${value.message}` : typeof value === 'string' ? value : '')

/** Hears everything that goes wrong in the main process, and keeps it going. `onStorm` gets called when it goes wrong again and again. */
export function listenToProcess(recorder: Recorder, onStorm: () => void): void {
  let recent: number[] = []
  process.on('uncaughtException', (error) => {
    recorder.note({ kind: 'exception', message: textOf(error) || 'An error without any text', stack: error.stack ?? '' })
    recent = [...recent.filter((at) => Date.now() - at < STORM_MS), Date.now()]
    if (recent.length >= STORM) onStorm()
  })
  process.on('unhandledRejection', (reason) => {
    recorder.note({ kind: 'rejection', message: textOf(reason) || 'A promise failed without any text', stack: reason instanceof Error ? (reason.stack ?? '') : '' })
  })
  app.on('child-process-gone', (_, { type, reason, name, exitCode }) => {
    if (reason === 'clean-exit' || reason === 'killed') return
    recorder.note({ kind: 'process-gone', message: `${name ?? type} ended by itself (${reason}, ${exitCode})` })
  })
  // JAY says itself what it couldn't do. Only its own lines count, and never the values that come after them.
  for (const level of ['warn', 'error'] as const) {
    const write = console[level]
    console[level] = (...parts: unknown[]) => {
      write.apply(console, parts)
      const [first, ...rest] = parts
      if (typeof first !== 'string' || !first.startsWith('[jay]')) return
      const error = rest.find((part) => part instanceof Error)
      recorder.note({ kind: 'logged', message: [first.slice(5).trim(), error && textOf(error)].filter(Boolean).join(': '), stack: error?.stack ?? '' })
    }
  }
}

export function listenToWindow(window: BrowserWindow, recorder: Recorder, onState: (state: 'good' | 'hanging' | 'gone') => void): void {
  const { webContents } = window
  webContents.on('render-process-gone', (_, { reason, exitCode }) => {
    if (reason === 'clean-exit') return
    onState('gone')
    recorder.note({ kind: 'window-gone', message: `The window’s program ended (${reason}, ${exitCode})` })
  })
  webContents.on('preload-error', (_, __, error) => recorder.note({ kind: 'exception', message: textOf(error), stack: error.stack ?? '' }))
  webContents.on('did-fail-load', (_, code, description, __, isMainFrame) => {
    // -3 means that another page took its place.
    if (isMainFrame && code !== -3) recorder.note({ kind: 'start', message: `The window couldn’t be loaded (${description || code})` })
  })
  webContents.on('did-finish-load', () => onState('good'))
  window.on('unresponsive', () => {
    onState('hanging')
    recorder.note({ kind: 'hang', message: 'The window didn’t react for several seconds' })
  })
  window.on('responsive', () => onState('good'))
  window.on('closed', () => onState('gone'))
}
