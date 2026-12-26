import { useChat } from '@/stores/chat'
import { useCouncil } from '@/stores/council'
import { useSystem } from '@/stores/system'
import { useSpeaker } from '@/stores/speaker'
import { useVoice } from '@/stores/voice'

export type CoreMode = 'idle' | 'listening' | 'thinking' | 'replying' | 'speaking' | 'offline'

/** What JAY is doing right now, derived from the stores. */
export function useCoreMode(): CoreMode {
  const hearing = useVoice((state) => state.hearing)
  const talking = useVoice((state) => state.talking && state.open)
  const speaking = useSpeaker((state) => state.speaking)
  const active = useSpeaker((state) => state.active)
  const activity = useChat((state): CoreMode | null => {
    if (state.activeId) {
      const started = state.messages.at(-1)?.content !== ''
      return started ? 'replying' : 'thinking'
    }
    return null
  })
  const council = useCouncil((state): CoreMode | null => {
    if (!state.running) return null
    return state.current?.steps.final?.content ? 'replying' : 'thinking'
  })
  const offline = useSystem((state) => state.provider !== null && !state.provider.activeModel)
  if (hearing === 'speech') return 'listening'
  if (hearing === 'words') return 'thinking'
  if (speaking) return 'speaking'
  return activity ?? council ?? (active ? 'thinking' : talking ? 'listening' : offline ? 'offline' : 'idle')
}
