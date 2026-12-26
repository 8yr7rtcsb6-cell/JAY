import { describe, expect, it } from 'vitest'
import { diffLines } from '../src/renderer/src/lib/diff'
import { highlight } from '../src/renderer/src/lib/highlight'

describe('showing code', () => {
  it('colours it without changing a character', () => {
    const code = "// a 'note'\nconst x = `two\nlines ${1}` + 'it\\'s' /* 5 */\nreturn 1_000.5"
    const lines = highlight(code)
    expect(lines.map((line) => line.map(({ text }) => text).join('')).join('\n')).toBe(code)
    expect(lines[0]).toEqual([{ kind: 'comment', text: "// a 'note'" }])
    expect(lines[1]?.[0]).toEqual({ kind: 'word', text: 'const' })
    expect(lines[2]?.at(-1)?.kind).toBe('comment')
    expect(lines[3]?.at(-1)).toEqual({ kind: 'number', text: '1_000.5' })
  })
  it('finds what changed', () => {
    expect(diffLines('a\nb\nc\n', 'a\nx\nc\nd\n').map(({ kind, text }) => kind[0] + text)).toEqual(['sa', 'rb', 'ax', 'sc', 'ad'])
    expect(diffLines('a', 'a')).toEqual([{ kind: 'same', text: 'a' }])
  })
})
