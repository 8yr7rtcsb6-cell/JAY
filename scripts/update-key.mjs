/**
 * Makes the key that signs updates: node scripts/update-key.mjs <file for the secret half>
 * The public half goes into launcher/source.json and is part of every installer. Whoever has the secret half
 * can put code on every computer with JAY, so it never belongs into the repository. Without it, the next
 * version has to be installed by hand.
 */
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = join(import.meta.dirname, '..')
const file = resolve(process.argv[2] ?? '')
if (!process.argv[2] || !relative(root, file).startsWith('..')) throw new Error('Name a file outside of this project')
const source = join(root, 'launcher', 'source.json')
const about = JSON.parse(readFileSync(source, 'utf8'))
if (about.key && !process.argv.includes('--replace')) throw new Error('There is a key already. Every JAY in use would refuse updates with another one. Add --replace if that is what you want.')
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
writeFileSync(file, `${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}\n`, { mode: 0o600, flag: 'wx' })
writeFileSync(source, `${JSON.stringify({ ...about, key: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }, null, 2)}\n`)
console.log(`The secret half is in ${file}. Keep it safe.`)
