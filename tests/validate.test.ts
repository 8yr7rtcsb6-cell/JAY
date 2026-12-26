import { describe, expect, it } from 'vitest'
import { isLocalEndpoint, normalizeEndpoint } from '@shared/endpoint'
import { parseAssistantRequest, parseSettingsPatch } from '../src/main/ipc/validate'

describe('IPC validation', () => {
  it('keeps valid settings and drops the rest', () => {
    expect(
      parseSettingsPatch({ endpoint: 'file:///etc', model: ' m ', shareMemories: 'yes', extra: 1 })
    ).toEqual({ model: 'm' })
  })

  it('rejects requests that do not end with the user', () => {
    const turns = [{ role: 'assistant', content: 'hi' }]
    expect(() => parseAssistantRequest({ requestId: 'r', turns })).toThrow()
    expect(() => parseAssistantRequest({ requestId: 'r', turns: [] })).toThrow()
  })

  it('tells local servers from remote ones', () => {
    expect(isLocalEndpoint('http://127.0.0.1:11434')).toBe(true)
    expect(isLocalEndpoint('http://[::1]:11434')).toBe(true)
    expect(isLocalEndpoint('http://127.0.0.1.example.com')).toBe(false)
  })

  it('normalizes endpoints', () => {
    expect(normalizeEndpoint(' http://127.0.0.1:11434/ ')).toBe('http://127.0.0.1:11434')
    expect(normalizeEndpoint('localhost')).toBeNull()
  })
})
