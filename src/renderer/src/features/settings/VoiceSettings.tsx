import { useEffect, useState } from 'react'
import {
  isPiperVoice,
  PIPER_VOICES,
  SPEED_RANGE,
  SPOKEN_LANGUAGES,
  SYSTEM_VOICE,
  WHISPER_MODELS,
  type SpokenReplies,
  type VoiceSettings as Setup
} from '@shared/voice'
import { Button, ConfirmButton } from '@/components/Button'
import { Slider } from '@/components/Slider'
import { megabytes, VoiceDownload } from '@/features/voice/VoiceDownload'
import { useSpeaker } from '@/stores/speaker'
import { useSystem } from '@/stores/system'
import { useVoice } from '@/stores/voice'
import { useInstalled, useVoiceFiles } from '@/stores/voiceFiles'

const REPLIES: Record<SpokenReplies, string> = {
  spoken: 'When I talk to JAY',
  always: 'Always',
  never: 'Never'
}

const useSetup = (): [Setup, (patch: Partial<Setup>) => void] => {
  const setup = useSystem((state) => state.settings.voice)
  return [setup, (patch) => void useSystem.getState().updateVoice(patch)]
}

interface SwitchProps {
  label: string
  hint: string
  setting: 'wake' | 'autoSend' | 'talkOver'
}

function Switch({ label, hint, setting }: SwitchProps): React.JSX.Element {
  const [setup, update] = useSetup()
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        checked={setup[setting]}
        onChange={(event) => update({ [setting]: event.target.checked })}
        className="mt-1 size-4 shrink-0 accent-cyan"
      />
      <span>
        {label}
        <span className="block text-sm text-mute">{hint}</span>
      </span>
    </label>
  )
}

interface VoiceSliderProps {
  label: string
  setting: 'speed' | 'volume'
  min: number
  max: number
  show: (value: number) => string
}

function VoiceSlider({ setting, ...rest }: VoiceSliderProps): React.JSX.Element {
  const [setup, update] = useSetup()
  return <Slider {...rest} value={setup[setting]} onChange={(value) => update({ [setting]: value })} />
}

function Recogniser({ serverField }: { serverField: React.ReactNode }): React.JSX.Element {
  const [{ recogniser }, update] = useSetup()
  const installed = useInstalled()
  const model = WHISPER_MODELS.find(({ id }) => id === recogniser)
  return (
    <>
      <label className="block">
        Speech recognition
        <select
          value={recogniser}
          onChange={(event) =>
            update({ recogniser: WHISPER_MODELS.find(({ id }) => id === event.target.value)?.id ?? 'server' })
          }
          className="field mt-1.5"
        >
          {WHISPER_MODELS.map(({ id, name, bytes }) => (
            <option key={id} value={id}>
              {name}, {megabytes(bytes)}
            </option>
          ))}
          <option value="server">My own whisper.cpp server</option>
        </select>
        {model && (
          <span className="mt-1.5 block text-sm text-mute">
            {model.about} Whisper runs on this computer{installed.includes(model.id) ? '' : ' after one download'}.
          </span>
        )}
      </label>
      {!model && serverField}
      {model &&
        (installed.includes(model.id) ? (
          <div className="-ml-3">
            <ConfirmButton
              label="Remove"
              target={`the ${model.name} model`}
              onConfirm={() => void useVoiceFiles.getState().remove(model.id)}
            />
          </div>
        ) : (
          <VoiceDownload primary ids={[model.id]} label={`Download ${megabytes(model.bytes)}`} />
        ))}
    </>
  )
}

function useSystemVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(() => speechSynthesis.getVoices())
  useEffect(() => {
    const update = (): void => setVoices(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', update)
    return () => speechSynthesis.removeEventListener('voiceschanged', update)
  }, [])
  return voices
}

function Voices(): React.JSX.Element {
  const [{ voice }, update] = useSetup()
  const installed = useInstalled()
  const error = useSpeaker((state) => state.error)
  const systemVoices = useSystemVoices()
  const { preview } = useSpeaker.getState()
  const usesSystem = !isPiperVoice(voice)

  return (
    <fieldset>
      <legend className="mb-2">Voice</legend>
      <ul className="divide-y divide-line border-y border-line">
        {PIPER_VOICES.map(({ id, name, about, licence, bytes }) => (
          <li key={id} className="flex min-h-14 items-center justify-between gap-3 py-2">
            <label className="flex items-center gap-3">
              <input
                type="radio"
                name="voice"
                checked={voice === id}
                onChange={() => update({ voice: id })}
                className="size-4 accent-cyan"
              />
              <span>
                {name}{' '}
                <span className="text-sm text-mute" title={`Licence: ${licence}`}>
                  {about}
                </span>
              </span>
            </label>
            {installed.includes(id) ? (
              <span className="flex items-center gap-1">
                <ConfirmButton
                  label="Remove"
                  target={name}
                  onConfirm={() => void useVoiceFiles.getState().remove(id)}
                />
                <Button aria-label={`Listen to ${name}`} onClick={() => preview(id)} className="px-3! py-1.5! text-sm">
                  Listen
                </Button>
              </span>
            ) : (
              <VoiceDownload ids={[id]} label={`Download ${megabytes(bytes)}`} />
            )}
          </li>
        ))}
        {systemVoices.length > 0 && (
          <li className="flex min-h-14 items-center justify-between gap-3 py-2">
            <label className="flex items-center gap-3">
              <input
                type="radio"
                name="voice"
                checked={usesSystem}
                onChange={() => update({ voice: SYSTEM_VOICE })}
                className="size-4 accent-cyan"
              />
              Built into your computer
            </label>
            {usesSystem && (
              <span className="flex min-w-0 items-center gap-2">
                <select
                  aria-label="System voice"
                  value={voice}
                  onChange={(event) => update({ voice: event.target.value })}
                  className="field min-w-0 py-1! text-sm"
                >
                  <option value={SYSTEM_VOICE}>Default</option>
                  {systemVoices.map(({ voiceURI, name, lang }) => (
                    <option key={voiceURI} value={`${SYSTEM_VOICE}:${voiceURI}`}>
                      {name} ({lang})
                    </option>
                  ))}
                </select>
                <Button aria-label="Listen to the system voice" onClick={() => preview()} className="px-3! py-1.5! text-sm">
                  Listen
                </Button>
              </span>
            )}
          </li>
        )}
      </ul>
      <p className="mt-2 text-sm text-mute">
        Piper voices speak English.{' '}
        {!usesSystem && !installed.includes(voice)
          ? systemVoices.length > 0
            ? 'Until you download this one, JAY uses your computer’s own voice.'
            : 'JAY stays silent until you download this one.'
          : systemVoices.length > 0 && 'For other languages, use a voice built into your computer.'}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-amber">
          {error}
        </p>
      )}
    </fieldset>
  )
}

const percent = (value: number): string => `${Math.round(value * 100)}%`

/** `microphone` and `serverField` come from Settings, which has the fields for devices and addresses. */
export function VoiceSettings({
  microphone,
  serverField
}: {
  microphone: React.ReactNode
  serverField: React.ReactNode
}): React.JSX.Element {
  const [setup, update] = useSetup()
  const problem = useVoice((state) => state.error)
  return (
    <>
      {microphone}
      <Recogniser serverField={serverField} />
      <label className="block">
        Language you speak
        <select
          value={setup.language}
          onChange={(event) => update({ language: event.target.value })}
          className="field mt-1.5"
        >
          {SPOKEN_LANGUAGES.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        {setup.language === 'auto' && (
          <span className="mt-1.5 block text-sm text-mute">Takes about twice as long as choosing one.</span>
        )}
      </label>
      <Switch
        setting="wake"
        label="Listen for “Hey JAY”"
        hint="Keeps the microphone on while JAY is open. The sound never leaves this computer and isn’t saved."
      />
      <Switch
        setting="autoSend"
        label="Send when I pause"
        hint="Otherwise your words go into the message box first."
      />
      <Switch
        setting="talkOver"
        label="Let me talk over JAY"
        hint="Off means only “Hey JAY” interrupts. Better if JAY keeps hearing itself through loud speakers."
      />
      {problem && (
        <p role="alert" className="text-sm text-amber">
          {problem}
        </p>
      )}
      <label className="block">
        Read replies aloud
        <select
          value={setup.replies}
          onChange={(event) => update({ replies: event.target.value as SpokenReplies })}
          className="field mt-1.5"
        >
          {Object.entries(REPLIES).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <Voices />
      <VoiceSlider
        label="Speed"
        setting="speed"
        min={SPEED_RANGE.min}
        max={SPEED_RANGE.max}
        show={(value) => `${value.toFixed(2).replace(/0$/, '')}×`}
      />
      <VoiceSlider label="Volume" setting="volume" min={0} max={1} show={percent} />
    </>
  )
}
