import { ChatPanel } from '@/features/chat/ChatPanel'
import { AiCore } from '@/features/core/AiCore'
import { useCoreMode, type CoreMode } from '@/features/core/mode'
import { VoiceControls } from '@/features/voice/VoiceControls'
import { useChat } from '@/stores/chat'
import { useSystem } from '@/stores/system'
import { Connections } from './Connections'
import { MachineStatus } from './MachineStatus'

const HEADLINES: Record<CoreMode, string> = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking',
  replying: 'Replying',
  speaking: 'Speaking',
  offline: 'No model'
}

export function JayPanel(): React.JSX.Element {
  const mode = useCoreMode()
  const checking = useSystem((state) => state.provider === null)
  const chatting = useChat((state) => state.messages.length > 0)

  return (
    <div className="@container flex h-full flex-col gap-2 pr-5 pb-5 pl-3">
      <section aria-label="JAY status" className="flex items-center gap-6 pt-1">
        {/* The core steps back to make room once there is a conversation. */}
        <div
          className={`shrink-0 transition-[width] duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
            chatting ? 'w-[min(12rem,32cqw)]' : 'w-[min(20rem,46cqw,42vh)]'
          }`}
        >
          <AiCore mode={mode} />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <p role="status" className="font-wide text-3xl font-semibold">
            <span key={mode} className="inline-block animate-enter">
              {checking ? 'Starting' : HEADLINES[mode]}
            </span>
          </p>
          <VoiceControls />
          <Connections />
          <MachineStatus />
        </div>
      </section>
      <ChatPanel />
    </div>
  )
}
