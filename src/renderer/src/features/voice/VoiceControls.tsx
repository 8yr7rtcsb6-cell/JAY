import { useKeyLabels } from '@/lib/keys'
import { useSystem } from '@/stores/system'
import { IconButton } from '@/components/IconButton'
import { useVoice } from '@/stores/voice'

/** Always visible, so nobody has to wonder whether the microphone is on. */
export function VoiceControls(): React.JSX.Element {
  const { wake, microphoneMuted, voiceMuted, recogniser } = useSystem((state) => state.settings.voice)
  const ready = useSystem((state) => recogniser === 'server' || !!state.voice?.installed.includes(recogniser))
  const open = useVoice((state) => state.open)
  const talking = useVoice((state) => state.talking)
  const withKeys = useKeyLabels()
  const allowed = useSystem((state) => state.settings.allowMicrophone)
  const { toggleMicrophone } = useVoice.getState()
  const update = useSystem.getState().updateVoice

  const text = !allowed
    ? 'Switched off in Settings'
    : microphoneMuted
    ? 'Microphone muted'
    : talking
      ? 'Microphone on'
      : open
        ? 'Say “Hey JAY”'
        : wake && !ready
          ? '“Hey JAY” needs a download'
          : 'Microphone off'

  return (
    <div role="group" aria-label="Voice" className="-ml-2 flex items-center gap-1">
      <IconButton
        icon={microphoneMuted ? 'muted' : 'microphone'}
        label={withKeys(microphoneMuted ? 'Unmute microphone' : 'Mute microphone', 'mute')}
        className={microphoneMuted ? 'text-amber' : open ? 'text-cyan' : ''}
        onClick={toggleMicrophone}
      />
      <IconButton
        icon={voiceMuted ? 'speakerOff' : 'speaker'}
        label={voiceMuted ? 'Unmute JAY’s voice' : 'Mute JAY’s voice'}
        className={voiceMuted ? 'text-amber' : ''}
        onClick={() => void update({ voiceMuted: !voiceMuted })}
      />
      <p className="flex items-center gap-2 truncate pl-1 text-sm text-mute">
        {open && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-cyan" />}
        {text}
      </p>
    </div>
  )
}
