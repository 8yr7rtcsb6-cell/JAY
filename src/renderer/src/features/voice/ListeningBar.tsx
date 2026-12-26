import { useEffect, useRef } from 'react'
import { IconButton } from '@/components/IconButton'
import { useChat } from '@/stores/chat'
import { useSpeaker } from '@/stores/speaker'
import { useSystem } from '@/stores/system'
import { microphoneLevel, useVoice } from '@/stores/voice'

const BARS = 48
const SAMPLE_MS = 60
const QUIET = 0.06

/** Scrolling loudness of the last few seconds. */
function LevelMeter(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const levels = new Array<number>(BARS).fill(0)
    const timer = setInterval(() => {
      levels.push(microphoneLevel())
      levels.shift()
      for (const [index, bar] of [...(ref.current?.children ?? [])].entries()) {
        ;(bar as HTMLElement).style.transform = `scaleY(${Math.max(QUIET, levels[index] ?? 0)})`
      }
    }, SAMPLE_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <div ref={ref} aria-hidden className="flex h-9 min-w-0 flex-1 items-center gap-0.5">
      {Array.from({ length: BARS }, (_, index) => (
        <span
          key={index}
          className="h-full flex-1 rounded-full bg-cyan"
          style={{ transform: `scaleY(${QUIET})` }}
        />
      ))}
    </div>
  )
}

function useHint(): string {
  const hearing = useVoice((state) => state.hearing)
  const open = useVoice((state) => state.open)
  const busy = useChat((state) => state.activeId !== null)
  const speaking = useSpeaker((state) => state.active)
  const { talkOver, autoSend } = useSystem((state) => state.settings.voice)
  if (hearing === 'words') return 'Writing down what you said'
  if (hearing === 'speech') return autoSend ? 'Pause when you’re done' : 'Pause, and your words go into the message box'
  if (busy || speaking) return talkOver ? 'Speak to interrupt' : 'Say “Hey JAY” to interrupt'
  return open ? 'Go ahead' : 'Opening the microphone'
}

/** Replaces the message box while JAY and the user talk. */
export function ListeningBar(): React.JSX.Element {
  const hint = useHint()
  const canStop = useChat((state) => state.activeId !== null)
  const speaking = useSpeaker((state) => state.active)
  const { end, toggleMicrophone } = useVoice.getState()

  return (
    <div className="animate-enter rounded-2xl border border-cyan bg-hull p-2 pl-4">
      <div className="flex items-center gap-2">
        <LevelMeter />
        <p role="status" className="shrink-0 px-2 text-sm text-mute">
          {hint}
        </p>
        {(canStop || speaking) && (
          <IconButton icon="stop" label="Stop this reply" onClick={() => useChat.getState().stop()} />
        )}
        <IconButton icon="microphone" label="Mute microphone" onClick={toggleMicrophone} />
        <IconButton icon="close" label="End conversation" onClick={end} />
      </div>
    </div>
  )
}
