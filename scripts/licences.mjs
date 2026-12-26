/** Writes docs/THIRD_PARTY.md: every package that ends up in JAY, with its licence. Run it after changing dependencies: npm run licences */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
/** Built into the window. They are development dependencies, because an installed JAY doesn't need them as packages. */
const WINDOW = ['@dimforge/rapier3d-compat', '@fontsource-variable/saira', '@mediapipe/tasks-vision', '@react-three/fiber', 'react', 'react-dom', 'react-markdown', 'remark-gfm', 'tailwindcss', 'three', 'three-mesh-bvh', 'zustand']
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages

const found = new Map()
/** Where Node would find `name` when `from` asks for it. */
const locate = (name, from) => {
  for (let folder = from; ; folder = folder.includes('node_modules/') ? folder.slice(0, folder.lastIndexOf('node_modules/')).replace(/\/$/, '') : '') {
    const place = `${folder ? `${folder}/` : ''}node_modules/${name}`
    if (lock[place]) return place
    if (!folder) return null
  }
}
const visit = (name, from) => {
  const place = locate(name, from)
  if (!place || found.has(place)) return
  const entry = lock[place]
  // Only types, a picture library that JAY leaves out of its packages, and the same esbuild once per system.
  if (name.startsWith('@types/') || name.startsWith('@esbuild/') || name.startsWith('@napi-rs/') || name === 'csstype') return
  found.set(place, { name, version: entry.version, licence: entry.license ?? 'not stated' })
  for (const next of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) visit(next, place)
}
for (const name of [...Object.keys(dependencies), ...WINDOW]) visit(name, '')

const texts = new Map()
const rows = [...found].map(([place, about]) => {
  const folder = join(root, place)
  const file = existsSync(folder) ? readdirSync(folder).find((name) => /^(licen[cs]e|copying)/i.test(name)) : undefined
  const licence = about.licence === 'not stated' && existsSync(folder) ? (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).license ?? 'not stated') : about.licence
  if (file) {
    const text = readFileSync(join(folder, file), 'utf8').replace(/\r/g, '').trim()
    texts.set(text, [...(texts.get(text) ?? []), about.name])
  }
  return { ...about, licence, text: Boolean(file) }
}).sort((a, b) => a.name.localeCompare(b.name))

const apache = readFileSync(join(root, 'resources', 'hands', 'LICENSE-APACHE.txt'), 'utf8').trim()
const intro = readFileSync(join(root, 'packaging', 'third-party.md'), 'utf8').trim()
const block = (text) => `\`\`\`text\n${text.replaceAll('```', "'''")}\n\`\`\``
const isApache = (text) => /Apache License\s+Version 2\.0/.test(text) && text.length > 8000
const lines = [
  intro, '', '## Packages', '', '| Package | Version | Licence |', '|---|---|---|',
  ...rows.map(({ name, version, licence }) => `| ${name} | ${version} | ${licence} |`),
  '', '## Licence texts', '',
  ...[...texts].filter(([text]) => !isApache(text)).flatMap(([text, names]) => [`### ${[...new Set(names)].join(', ')}`, '', block(text), '']),
  '### MIT licence', '', 'For the packages above that name it but come without a text: @react-three/fiber, © Poimandres, standardwebhooks, © Svix, ONNX Runtime, © Microsoft Corporation, Silero VAD, © Silero Team, LiteLLM, © Berri AI, and Whisper, © OpenAI.', '', block(readFileSync(join(root, 'LICENSE'), 'utf8').trim().replace(/^Copyright.*$/m, 'Copyright (c) the holders named above')), '',
  '### Apache License 2.0', '', 'For the packages above that name it.', '', block(apache), ''
]
writeFileSync(join(root, 'docs', 'THIRD_PARTY.md'), `${lines.join('\n').trimEnd()}\n`)
console.log(`${rows.length} packages. Without a text of their own: ${rows.filter(({ text }) => !text).map(({ name, licence }) => `${name} (${licence})`).join(', ')}`)
