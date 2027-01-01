/**
 * Builds installers: node scripts/package.mjs linux-x64 win32-x64 darwin-arm64
 * Each system gets its own folder with only what JAY needs there, so one computer can build them all.
 * Signing for macOS without a Mac needs rcodesign (JAY_RCODESIGN=/path/to/it).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { baseOf } from './base.mjs'

const root = join(import.meta.dirname, '..')
const output = join(root, 'dist')
const targets = process.argv.slice(2)
const known = ['linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64', 'darwin-arm64', 'darwin-x64']
if (targets.length === 0 || targets.some((target) => !known.includes(target))) throw new Error(`Name one or more of ${known.join(', ')}`)
if (!existsSync(join(root, 'out', 'main', 'index.js'))) throw new Error('Run "npm run build" first')

const about = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const electron = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages['node_modules/electron'].version
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const run = (command, args, cwd, env = {}) => execFileSync(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'], shell: command.endsWith('.cmd') })

if (!existsSync(join(root, 'packaging', 'node_modules'))) run(npm, ['ci', '--no-fund', '--no-audit'], join(root, 'packaging'))

for (const target of targets) {
  const [os, cpu] = target.split('-')
  const stage = join(output, 'stage', target)
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  for (const name of ['package.json', 'package-lock.json']) cpSync(join(root, name), join(stage, name))
  // Exactly the versions in the lock, for that system, and no install scripts.
  run(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-fund', '--no-audit', `--os=${os}`, `--cpu=${cpu}`, ...(os === 'linux' ? ['--libc=glibc'] : [])], stage)
  // Source maps name files that an installed JAY doesn't have.
  for (const name of ['out', 'launcher', 'resources']) cpSync(join(root, name), join(stage, name), { recursive: true, filter: (path) => !path.endsWith('.map') })
  const { name, version, description, main, dependencies, optionalDependencies } = about
  // So the launcher knows which updates fit.
  writeFileSync(join(stage, 'launcher', 'about.json'), JSON.stringify({ version, base: baseOf() }))
  // JAY's code is MIT, but the voices bring eSpeak NG along, so the package as a whole is under its licence.
  const license = 'GPL-3.0-or-later'
  writeFileSync(join(stage, 'package.json'), JSON.stringify({ name, productName: 'JAY', version, description, license, main, // A deb needs a home page and JAY has none. This ending is reserved, so it never leads anywhere.
    author: 'JAY contributors', homepage: 'https://jay.invalid', desktopName: 'jay.desktop', dependencies, optionalDependencies }))

  const flag = { linux: '--linux', win32: '--win', darwin: '--mac' }[os]
  run(process.execPath, [join(root, 'packaging', 'node_modules', 'electron-builder', 'cli.js'), flag, `--${cpu}`, '--projectDir', stage, '--config', join(root, 'packaging', 'builder.cjs')], join(root, 'packaging'), {
    JAY_ELECTRON: electron, JAY_OUTPUT: join(output, 'work', target), CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    ...(os === 'win32' && process.platform !== 'win32' ? { ELECTRON_BUILDER_WINE_TOOLSET_DIR: join(root, 'packaging', 'uninstaller') } : {})
  })
  const made = join(output, 'work', target)
  if (os === 'darwin') {
    const folder = join(made, cpu === 'arm64' ? 'mac-arm64' : 'mac')
    // Apple's processors refuse a program without any signature. This one has no name on it, so macOS still warns.
    run(process.env.JAY_RCODESIGN ?? 'rcodesign', ['sign', join(folder, 'JAY.app')], folder)
    const file = join(made, `JAY-Mark-I-${version}-mac-${cpu}.zip`)
    rmSync(file, { force: true })
    run('zip', ['-qry', file, 'JAY.app'], folder)
  }
  for (const file of readdirSync(made)) if (/\.(deb|rpm|exe|zip|tar\.gz)$/.test(file)) cpSync(join(made, file), join(output, file))
}

const files = readdirSync(output).filter((name) => /\.(deb|rpm|exe|zip|tar\.gz)$/.test(name)).sort()
const sums = []
for (const file of files) {
  const hash = createHash('sha256')
  for await (const part of createReadStream(join(output, file))) hash.update(part)
  sums.push(`${hash.digest('hex')}  ${file}`)
}
writeFileSync(join(output, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`)
console.log(sums.join('\n'))
