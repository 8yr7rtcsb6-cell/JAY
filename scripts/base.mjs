/**
 * What an update can't bring, as one number: Electron, the packages, the launcher and the files that native
 * code opens. Two versions with the same number can follow each other without a new installer.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const read = (name) => JSON.parse(readFileSync(join(root, name), 'utf8'))
const filesIn = (folder) => readdirSync(join(root, folder), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => join(parentPath, name).slice(root.length + 1).replaceAll('\\', '/'))

export function baseOf() {
  const packages = Object.entries(read('package-lock.json').packages).filter(([path, { dev }]) => path !== '' && !dev).map(([path, { version, integrity }]) => [path, version, integrity])
  const files = ['launcher', 'resources/voice', 'resources/engineering'].flatMap(filesIn).filter((path) => /^resources|\.cjs$/.test(path)).concat('packaging/builder.cjs').sort()
  const sum = createHash('sha256').update(JSON.stringify([read('package-lock.json').packages['node_modules/electron'].version, packages.sort()]))
  for (const file of files) sum.update(`\n${file}\n`).update(readFileSync(join(root, file)))
  return sum.digest('hex')
}
