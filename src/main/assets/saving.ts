import { constants } from 'node:fs'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { AssetError } from './check'
import type { AssetStore } from './store'

/** Writes the original where the user says. A model of several files gets a folder, because its files look for each other. */
export async function saveOriginal(window: BrowserWindow, assets: AssetStore, id: string): Promise<boolean> {
  const files = await assets.read(id)
  const [first] = files
  if (!first) throw new AssetError('This model has no files.')
  if (files.length === 1) {
    const { canceled, filePath } = await dialog.showSaveDialog(window, { title: 'Save the original file', defaultPath: basename(first.path) })
    if (canceled || !filePath) return false
    await writeFile(filePath, first.bytes)
    return true
  }
  const { canceled, filePaths } = await dialog.showOpenDialog(window, { title: 'Choose a folder for the original files', properties: ['openDirectory', 'createDirectory'] })
  const [folder] = filePaths
  if (canceled || !folder) return false
  const targets = files.map(({ path }) => join(folder, ...path.split('/')))
  for (const target of targets) {
    if (await access(target, constants.F_OK).then(() => true, () => false)) throw new AssetError(`There is already a file called ${basename(target)} in that folder. Pick an empty one.`)
  }
  for (const [index, { bytes }] of files.entries()) {
    const target = targets[index] ?? ''
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes, { flag: 'wx' })
  }
  return true
}
