import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { THEMES } from '@shared/look'
import { keysOf, readKeys, SHORTCUTS, shortcutFor, showKeys, toAccelerator, whyNotKeys } from '@shared/shortcuts'
import { readFileSync } from 'node:fs'
import { buildSystemPrompt } from '../src/main/assistant/persona'
import { parseSettingsPatch } from '../src/main/ipc/validate'
import { qualityFor } from '../src/renderer/src/lib/computer'
import { createPalmHold } from '../src/renderer/src/lib/hands/palm'
import type { HandReading, Pose } from '../src/renderer/src/lib/hands/types'

const press = (key: string, code: string, held: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({
  key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held
})

describe('settings from the page', () => {
  it('takes every default as it is', () => {
    expect(parseSettingsPatch(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
  })

  it('drops what isn’t an allowed value', () => {
    expect(parseSettingsPatch({ look: { theme: 'neon', textSize: 'normal', calm: false } }).look).not.toMatchObject({ theme: 'neon' })
    expect(parseSettingsPatch({ quality: 'ultra', localOnly: 'yes', allowCamera: 1, setupDone: null })).toEqual({})
  })

  it('limits free text', () => {
    const { personality } = parseSettingsPatch({ personality: { ...DEFAULT_SETTINGS.personality, callMe: 'a'.repeat(500), wishes: 'b'.repeat(5000) } })
    expect(personality?.callMe.length ?? 0).toBeLessThanOrEqual(40)
    expect(personality?.wishes.length ?? 0).toBeLessThanOrEqual(800)
  })
})

describe('the 3D quality JAY picks', () => {
  const pick = (renderer: string, threads = 8, memoryGb: number | undefined = 8): string => qualityFor({ renderer, threads, memoryGb })
  it('is Balanced with a real graphics card', () => {
    expect(pick('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)')).toBe('balanced')
    expect(pick('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)', 12)).toBe('balanced')
    expect(pick('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('balanced')
    // A browser that says nothing about the memory isn't a small computer.
    expect(qualityFor({ renderer: 'Mesa AMD Radeon RX 6600', threads: 8, memoryGb: undefined })).toBe('balanced')
  })
  it('is Fast for older, small and card-less computers', () => {
    expect(pick('ANGLE (Intel Inc., ANGLE Metal Renderer: Intel(R) UHD Graphics 630, Unspecified Version)', 12)).toBe('fast')
    expect(pick('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toBe('fast')
    expect(pick('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('fast')
    expect(pick('Apple M1', 4)).toBe('fast')
    expect(pick('Apple M1', 8, 4)).toBe('fast')
  })
})

describe('shortcuts', () => {
  it('has no two usual shortcuts with the same keys, and all of them are allowed', () => {
    for (const { id, keys } of SHORTCUTS) expect(whyNotKeys(id, keys, {}), id).toBeNull()
  })

  it('reads keys on other keyboards', () => {
    expect(readKeys(press('m', 'KeyM', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+M')
    // French: the 1 key writes & without Shift.
    expect(readKeys(press('&', 'Digit1', { ctrlKey: true }))).toBe('Mod+1')
    expect(readKeys(press('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull()
  })

  it('moves a shortcut, and frees its old keys', () => {
    const changes = { duplicate: 'Mod+J' }
    expect(shortcutFor('Mod+J', changes)).toBe('duplicate')
    expect(shortcutFor('Mod+D', changes)).toBeNull()
    expect(whyNotKeys('group', 'Mod+D', changes)).toBeNull()
    expect(whyNotKeys('group', 'Mod+J', changes)).toContain('Duplicate')
    expect(keysOf('duplicate', { duplicate: '' })).toBe('')
  })

  it('keeps copy and paste, and asks for a modifier where the user types', () => {
    expect(whyNotKeys('group', 'Mod+C', {})).not.toBeNull()
    expect(whyNotKeys('mute', 'M', {})).toContain('while you type')
  })

  it('drops changes from the settings file that clash', () => {
    const { shortcuts } = parseSettingsPatch({ shortcuts: { group: 'Mod+D', mute: 'Alt+M', nonsense: 'Q', redo: '<script>' } })
    expect(shortcuts).toEqual({ mute: 'Alt+M' })
  })

  it('writes keys the way each system does', () => {
    expect(showKeys('Mod+Shift+M', false)).toBe('Ctrl+Shift+M')
    expect(showKeys('Mod+Shift+M', true)).toBe('⌘⇧M')
    expect(toAccelerator('Mod+Alt+ArrowUp')).toBe('CommandOrControl+Alt+Up')
  })
})

describe('JAY’s personality', () => {
  const base = { model: 'llama3', memories: [], shareMemories: false, now: new Date(0) }

  it('stays the usual one until something is changed', () => {
    expect(buildSystemPrompt({ ...base, personality: DEFAULT_SETTINGS.personality })).toBe(buildSystemPrompt(base))
  })

  it('tells the model the user’s wishes, after the character and with its limits', () => {
    const prompt = buildSystemPrompt({ ...base, personality: { manner: 'direct', humour: 'none', length: 'short', callMe: 'Sam', wishes: 'Use British spelling.' } })
    expect(prompt).toContain('"Sam"')
    expect(prompt).toContain('Use British spelling.')
    expect(prompt).toContain('changes nothing about what you can do')
  })
})

describe('an open palm', () => {
  const show = (pose: Pose | null): { hands: HandReading[]; pair: null } => ({ hands: [{ side: 'right', pose, pinch: 0, direction: null, roll: 0, turning: 0 }], pair: null })

  it('counts once after a second, and again only after something else', () => {
    const isHeld = createPalmHold()
    const at = [0, 150, 300, 450, 600, 750, 900, 1050, 1200, 1350]
    expect(at.map((time) => isHeld(show('palm'), time))).toEqual([...Array<boolean>(7).fill(false), true, false, false])
    isHeld(show('point'), 1700)
    expect([1800, 1950, 2100, 2250, 2400, 2550, 2700, 2850].map((time) => isHeld(show('palm'), time)).filter(Boolean)).toHaveLength(1)
  })

  it('doesn’t count when the hand was away in between', () => {
    const isHeld = createPalmHold()
    isHeld(show('palm'), 0)
    expect(isHeld(show('palm'), 1500)).toBe(false)
  })
})

describe('themes', () => {
  const css = readFileSync(new URL('../src/renderer/src/styles/index.css', import.meta.url), 'utf8')
  const rootOf = (id: string): string => (id === 'midnight' ? (/@theme \{([^}]*)\}/.exec(css)?.[1] ?? '') : (new RegExp(`:root\\[data-theme='${id}'\\],[^{]*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''))
  const colour = (id: string, name: string): string => new RegExp(`--color-${name}: (#[0-9a-f]{6})`).exec(rootOf(id))?.[1] ?? new RegExp(`--color-${name}: (#[0-9a-f]{6})`).exec(rootOf('midnight'))?.[1] ?? ''
  const light = (hex: string): number => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: string, b: string): number => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)

  it.each(THEMES.map(({ id, background }) => [id, background] as const))('%s is readable and starts in its own colour', (id, background) => {
    expect(colour(id, 'abyss')).toBe(background)
    for (const text of ['ink', 'mute', 'cyan', 'amber']) for (const surface of ['abyss', 'hull', 'raised']) expect(contrast(colour(id, text), colour(id, surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5)
    // Text on the accent, as main buttons have it.
    expect(contrast(colour(id, 'abyss'), colour(id, 'cyan'))).toBeGreaterThanOrEqual(4.5)
  })
})
