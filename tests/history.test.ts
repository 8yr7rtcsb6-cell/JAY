import { expect, it } from 'vitest'
import { toTurns } from '@/lib/history'

it('hides commands and failures from the model', () => {
  const turns = toTurns([
    { id: '1', role: 'user', content: '/time' },
    { id: '2', role: 'assistant', content: 'noon', source: 'skill' },
    { id: '3', role: 'user', content: 'lost' },
    { id: '4', role: 'assistant', content: '', error: { code: 'offline', message: '' } },
    { id: '5', role: 'user', content: 'hi' },
    { id: '6', role: 'assistant', content: 'hello', source: 'model' },
    { id: '7', role: 'user', content: 'next' }
  ])
  expect(turns.map((turn) => turn.content)).toEqual(['hi', 'hello', 'next'])
})
