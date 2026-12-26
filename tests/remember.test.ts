import { describe, expect, it } from 'vitest'
import { hearDecision, hearMemory } from '../src/shared/remember'

const heard = (text: string): string | null => {
  const found = hearMemory(text, [])
  return found && 'suggestion' in found ? `${found.asked ? 'asked' : 'mentioned'} ${found.suggestion.topic}: ${found.suggestion.text}` : found ? 'refused' : null
}

describe('what is worth remembering', () => {
  it.each([
    ['Remember that I use metric units.', 'asked other: I use metric units'],
    ['JAY, please remember I prefer short answers', 'asked preference: I prefer short answers'],
    ['Can you remember that I like tea?', 'asked preference: I like tea'],
    ['Remember: the workshop is closed on Mondays', 'asked other: The workshop is closed on Mondays'],
    ['Keep in mind that my printer is a MK4S', 'asked other: My printer is a MK4S'],
    ['/remember I like Rust', 'asked preference: I like Rust'],
    ['I prefer PETG for outdoor parts. Which nozzle temperature?', 'mentioned preference: I prefer PETG for outdoor parts'],
    ['Always answer in German.', 'mentioned preference: Always answer in German'],
    ['I’m working on a robot arm', 'mentioned work: I’m working on a robot arm'],
    ['My name is Sam', 'mentioned about: My name is Sam']
  ])('%s', (text, expected) => expect(heard(text)).toBe(expected))

  it.each([
    'Do you remember what we said?', 'Remember when we built the lamp?', 'Remember me?', 'I like it', 'I like that idea', 'I’d like a red cube', 'I want to know more',
    'What do I like?', 'Make this cylinder 50 mm tall', 'I love how that looks', 'I don’t want you to change it', 'Hello', ''
  ])('leaves “%s” alone', (text) => expect(heard(text)).toBeNull())

  it('never offers to keep secrets', () => {
    expect(heard('Remember that my password is hunter2')).toBe('refused')
    expect(heard('Remember my card 4111 1111 1111 1111')).toBe('refused')
    expect(heard('I use a PC with the api key sk-123')).toBeNull()
  })
  it('doesn’t ask twice, but does when asked to', () => {
    const known = [{ id: '1', text: 'I prefer PETG!', topic: 'preference' as const, createdAt: 1 }]
    expect(hearMemory('i prefer petg', known)).toBeNull()
    expect(hearMemory('I prefer PETG', [], ['I prefer PETG'])).toBeNull()
    expect(hearMemory('Remember that I prefer PETG', [], ['I prefer PETG'])).not.toBeNull()
  })
  it('hears a yes, a no, and something else', () => {
    expect(['Yes', 'yes please', 'sure, jay', 'OK.', 'Remember it'].map(hearDecision)).toEqual([true, true, true, true, true])
    expect(['No', 'no thanks', 'Don’t', 'never mind'].map(hearDecision)).toEqual([false, false, false, false])
    expect(['yes, make it red', 'no problem', 'what?'].map(hearDecision)).toEqual([null, null, null])
  })
})
