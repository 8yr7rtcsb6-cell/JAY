import { isPiperVoice, PIPER_VOICES, WHISPER_MODELS, type VoiceFileId } from '@shared/voice'
import { IconButton } from '@/components/IconButton'
import { useSystem } from '@/stores/system'
import { useVoice } from '@/stores/voice'
import { useInstalled } from '@/stores/voiceFiles'
import { megabytes, VoiceDownload } from './VoiceDownload'

/** Shown when someone wants to talk before JAY has what it needs for that. */
export function VoiceSetup(): React.JSX.Element {
  const { recogniser, voice } = useSystem((state) => state.settings.voice)
  const installed = useInstalled()
  const { dismissSetup, start } = useVoice.getState()

  if (recogniser === 'server') {
    return (
      <Card onClose={dismissSetup}>
        <p>
          Your Whisper server isn’t answering. Start it, or let JAY recognise speech by itself under Settings, Voice.
        </p>
      </Card>
    )
  }

  const model = WHISPER_MODELS.find(({ id }) => id === recogniser)
  const speaker = PIPER_VOICES.find(({ id }) => id === voice)
  const needed: { id: VoiceFileId; bytes: number }[] = []
  if (model) needed.push(model)
  if (speaker && isPiperVoice(voice) && !installed.includes(voice)) needed.push(speaker)
  const size = needed.reduce((sum, { bytes }) => sum + bytes, 0)

  return (
    <Card onClose={dismissSetup}>
      <p>
        To talk with you, JAY needs Whisper to understand speech
        {needed.length > 1 && speaker ? ` and the voice ${speaker.name} to answer` : ''}. Everything runs on
        this computer, so what you say stays here.
      </p>
      <VoiceDownload
        primary
        ids={needed.map(({ id }) => id)}
        label={`Download ${megabytes(size)}`}
        onDone={start}
      />
    </Card>
  )
}

function Card({ children, onClose }: { children: React.ReactNode; onClose: () => void }): React.JSX.Element {
  return (
    <section
      aria-label="Set up voice"
      className="mb-2 flex animate-enter items-start gap-2 rounded-2xl border border-line bg-hull p-4 pr-2"
    >
      <div className="min-w-0 flex-1 space-y-3">{children}</div>
      <IconButton icon="close" label="Not now" onClick={onClose} className="-mt-2" />
    </section>
  )
}
