/**
 * Makes the update for JAYs that are installed already: node scripts/release.mjs
 * It needs a build in out/ and the secret key in JAY_UPDATE_KEY. Everything in dist/release belongs to
 * the GitHub release of this version, beside the installers. With --check it only looks whether the key and
 * the release notes are right.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import updates from '../launcher/updates.cjs'
import { baseOf } from './base.mjs'

/** A file this large is a download of its own, so it is only fetched when it changed. */
const LARGE = 200_000

const root = join(import.meta.dirname, '..')
const output = join(root, 'dist', 'release')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { key } = JSON.parse(readFileSync(join(root, 'launcher', 'source.json'), 'utf8'))
if (!process.env.JAY_UPDATE_KEY) throw new Error('JAY_UPDATE_KEY is missing')
const secret = createPrivateKey({ key: Buffer.from(process.env.JAY_UPDATE_KEY, 'base64'), format: 'der', type: 'pkcs8' })
if (createPublicKey(secret).export({ format: 'der', type: 'spki' }).toString('base64') !== key) throw new Error('This key doesn’t belong to launcher/source.json, so every JAY would refuse the update')

/** The text under "New in …" is what people read before they say yes. */
const news = new RegExp(`^## New in ${version.replaceAll('.', '\\.')}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(readFileSync(join(root, 'docs', 'RELEASE_NOTES.md'), 'utf8'))?.[1]?.trim()
if (!news) throw new Error(`docs/RELEASE_NOTES.md has no "New in ${version}"`)
const notes = news.replaceAll('**', '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
if (process.argv.includes('--check')) {
  console.log(`The key and the release notes for JAY ${version} are right`)
  process.exit()
}

const hash = (content) => createHash('sha256').update(content).digest('hex')
const files = readdirSync(join(root, 'out'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.endsWith('.map'))
  .map(({ parentPath, name }) => {
    const path = join(parentPath, name)
    const content = readFileSync(path)
    return { path: path.slice(root.length + 1).replaceAll('\\', '/'), content, size: content.length, sha256: hash(content) }
  })
  .sort((a, b) => (a.path < b.path ? -1 : 1))
if (!readFileSync(join(root, 'out', 'main', 'index.js'), 'utf8').includes(`"${version}"`)) throw new Error('out/ is from another version. Run "npm run build" first')

rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
const parts = [...files.filter(({ size }) => size >= LARGE).map((file) => [file]), files.filter(({ size }) => size < LARGE)].map((group) => {
  const whole = Buffer.concat(group.map(({ content }) => content))
  const packed = brotliCompressSync(whole, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: whole.length } })
  const sha256 = hash(packed)
  const name = `part-${sha256.slice(0, 16)}.br`
  writeFileSync(join(output, name), packed)
  return { name, size: packed.length, sha256, files: group.map(({ path, size, sha256: sum }) => ({ path, size, sha256: sum })) }
})
const signed = JSON.stringify({ version, base: baseOf(), at: Date.now(), notes, parts })
const list = JSON.stringify({ signed, signature: sign(null, Buffer.from(updates.PURPOSE + signed), secret).toString('base64') })
updates.openRelease(list, key)
writeFileSync(join(output, 'update.json'), list)
const { address } = JSON.parse(readFileSync(join(root, 'launcher', 'source.json'), 'utf8'))
const docs = address.replace(/\/releases\/?$/, '/blob/main/docs')
writeFileSync(join(root, 'dist', 'release-notes.md'), `${news.replace(/\]\((?=[A-Z_]+\.md)/g, `](${docs}/`)}

An installed JAY from 0.5.0 on can update itself under **Settings → About and help**. [Installation](${docs}/INSTALLATION.md) says which file to download.
`)
console.log(`JAY ${version}: ${parts.length} parts, ${(parts.reduce((sum, { size }) => sum + size, 0) / 1e6).toFixed(1)} MB when everything is new`)
