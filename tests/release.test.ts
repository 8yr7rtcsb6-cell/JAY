import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELEASE } from '@shared/about'
import { anchorOf, DOCS, isDoc, readDoc } from '@/lib/docs'

const root = join(import.meta.dirname, '..')

describe('the documents', () => {
  it('are all in JAY, name this release, and lead nowhere that doesn’t exist', async () => {
    const files = (await readdir(join(root, 'docs'))).filter((name) => name.endsWith('.md')).sort()
    expect(DOCS.map(({ file }) => file).sort()).toEqual(files)
    for (const { file } of DOCS) {
      const text = await readDoc(file)
      if (file !== 'RUNNING_JAY.md') expect(text, file).toContain('JAY Mark I')
      const headings = [...text.matchAll(/^#{2,3} (.+)$/gm)].map(([, heading = '']) => anchorOf(heading))
      for (const [, target = ''] of text.replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)]+)\)/g)) {
        if (/^https?:/.test(target)) continue
        const [name = '', anchor] = target.split('#')
        if (name) expect(isDoc(name), `${file} → ${target}`).toBe(true)
        else expect(headings, `${file} → ${target}`).toContain(anchor)
      }
    }
    expect(await readDoc('RELEASE_NOTES.md')).toContain(`# JAY Mark I — Version ${RELEASE.version}`)
  })

  it('name every package at the version that ships', async () => {
    const licences = await readDoc('THIRD_PARTY.md')
    const { dependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    const { packages } = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> }
    for (const name of [...Object.keys(dependencies), 'react', 'three', '@mediapipe/tasks-vision']) {
      expect(licences, 'Run "npm run licences"').toContain(`| ${name} | ${packages[`node_modules/${name}`]?.version} |`)
    }
  })
})
