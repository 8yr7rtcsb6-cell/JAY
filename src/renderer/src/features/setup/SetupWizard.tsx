import { useEffect, useRef, useState } from 'react'
import { RECOMMENDED_MODEL } from '@shared/defaults'
import { isLocalEndpoint } from '@shared/endpoint'
import { isPiperVoice, PIPER_VOICES, WHISPER_MODELS } from '@shared/voice'
import { Button } from '@/components/Button'
import { ModelDownload } from '@/components/ModelDownload'
import { LocalModelSelect } from '@/components/ModelSelect'
import { Switch } from '@/components/Switch'
import { ThemeChoice } from '@/components/ThemeChoice'
import { PlanCards } from '@/features/account/PlanCards'
import { AccountNotice, SignIn } from '@/features/account/SignIn'
import { CameraTest, MicrophoneTest } from '@/features/settings/DeviceTests'
import { DeviceField } from '@/features/settings/fields'
import { RememberSwitches } from '@/features/settings/MemorySettings'
import { CallMeField } from '@/features/settings/PersonalitySettings'
import { LocalOnlySwitch } from '@/features/settings/PrivacySettings'
import { megabytes, VoiceDownload } from '@/features/voice/VoiceDownload'
import { useAccount } from '@/stores/account'
import { useChat } from '@/stores/chat'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'
import { useInstalled } from '@/stores/voiceFiles'

function Welcome(): React.JSX.Element {
  return (
    <>
      <CallMeField />
      <ThemeChoice />
    </>
  )
}

/** Sign in first, then the plans. Without an account it is Community. */
function Account(): React.JSX.Element {
  const state = useAccount((store) => store.state)
  if (state === null || state.email === null) {
    return (
      <>
        <p>To see the plans and choose one, sign in online or create an online account. It is separate from the account you just opened JAY with. You can also go on without: that is JAY Community, it’s free, and you can sign in later in Settings.</p>
        <SignIn />
        <AccountNotice />
      </>
    )
  }
  return (
    <>
      <p>{state.mustChoose ? 'You’re signed in. Now pick your plan. You can change it later in Settings.' : 'You’re signed in. You can subscribe to a plan here, now or later in Settings, or go on with the one you have.'}</p>
      <PlanCards />
      <AccountNotice />
    </>
  )
}

function Privacy(): React.JSX.Element {
  return (
    <>
      <p>JAY keeps everything encrypted on this computer and has no tracking. It only goes online for things you ask for. If you want none of that, switch it off here.</p>
      <LocalOnlySwitch />
      <p className="text-sm text-mute">Local-only mode also blocks the downloads in the next steps. You can switch it on afterwards instead, in Settings under Privacy.</p>
      <RememberSwitches />
    </>
  )
}

const Good = ({ children }: { children: string }): React.JSX.Element => <p className="text-cyan">{children}</p>

function Blocked(): React.JSX.Element {
  return <p className="text-amber">Local-only mode is on, so JAY can’t download this. Go back a step to switch it off for now.</p>
}

function LocalAi(): React.JSX.Element {
  const provider = useSystem((state) => state.provider)
  const { endpoint, localOnly } = useSystem((state) => state.settings)
  const has = (provider?.models.length ?? 0) > 0
  return (
    <>
      <p>JAY thinks with free AI models that run on your own computer, through a program called Ollama. Without one it still does its built-in 3D and computer commands.</p>
      {!provider ? null : has ? (
        <>
          <Good>Ollama is running and has a model. You’re ready to talk.</Good>
          <div>
            Model to use
            <LocalModelSelect label="Model to use" className="mt-1.5" />
          </div>
        </>
      ) : provider.online ? (
        <>
          <Good>Ollama is running.</Good>
          {localOnly ? <Blocked /> : <ModelDownload model={RECOMMENDED_MODEL} />}
          <p className="text-sm text-mute">A good first model, about 2.5 GB. You can go on while it downloads.</p>
        </>
      ) : localOnly && !isLocalEndpoint(endpoint) ? (
        <p className="text-amber">Your Ollama is on another computer, which local-only mode doesn’t allow.</p>
      ) : (
        <>
          <p className="text-mute">
            JAY can’t find Ollama yet. Get it from{' '}
            <a href="https://ollama.com/download" target="_blank" rel="noreferrer" className="text-cyan underline underline-offset-3">
              ollama.com/download
            </a>{' '}
            and start it. This page notices by itself.
          </p>
          <p className="text-sm text-mute">
            You can also use Claude, ChatGPT, Gemini and others with your own API key.{' '}
            <button type="button" onClick={() => leave(() => useUi.getState().openSettings('services'))} className="text-cyan underline-offset-3 hover:underline">
              Finish here and add a key
            </button>
          </p>
        </>
      )}
    </>
  )
}

function Voice(): React.JSX.Element {
  const { voice: setup, localOnly } = useSystem((state) => state.settings)
  const update = useSystem((state) => state.updateVoice)
  const installed = useInstalled()
  const model = WHISPER_MODELS.find(({ id }) => id === setup.recogniser)
  const speaker = isPiperVoice(setup.voice) ? PIPER_VOICES.find(({ id }) => id === setup.voice) : undefined
  const needed = [model, speaker].filter((entry) => entry !== undefined).filter(({ id }) => !installed.includes(id))
  return (
    <>
      <p>To talk with JAY, it needs one download to understand speech and one for its voice. Both are free and run on this computer.</p>
      {needed.length === 0 ? (
        <Good>Everything for talking is here.</Good>
      ) : localOnly ? (
        <Blocked />
      ) : (
        <VoiceDownload primary ids={needed.map(({ id }) => id)} label={`Download ${megabytes(needed.reduce((sum, { bytes }) => sum + bytes, 0))}`} />
      )}
      <label className="block">
        JAY’s voice
        <select value={setup.voice} onChange={(event) => void update({ voice: event.target.value })} className="field mt-1.5">
          {!speaker && <option value={setup.voice}>Built into your computer</option>}
          {PIPER_VOICES.map(({ id, name, about }) => (
            <option key={id} value={id}>
              {name}, {about}
            </option>
          ))}
        </select>
      </label>
      <Switch
        label="Listen for “Hey JAY”"
        hint="Keeps the microphone on while JAY is open. The sound never leaves this computer and isn’t saved."
        checked={setup.wake}
        onChange={(wake) => void update({ wake })}
      />
      <DeviceField label="Microphone" kind="audioinput" setting="microphoneId" />
      <MicrophoneTest />
    </>
  )
}

function Camera(): React.JSX.Element {
  const control = useSystem((state) => state.settings.hands.control)
  const updateHands = useSystem((state) => state.updateHands)
  return (
    <>
      <p>With a camera you can show JAY things and move 3D objects with your hands. It only runs while you switch it on, and the video stays here.</p>
      <DeviceField label="Camera" kind="videoinput" setting="cameraId" />
      <CameraTest />
      <Switch
        label="Move 3D objects with my hands"
        hint="Pinch to grab, turn your wrist to turn, use both hands to resize."
        checked={control}
        onChange={(next) => void updateHands({ control: next })}
      />
    </>
  )
}

const IDEAS = ['Create a metallic blue sphere', 'Remember that I use metric units', 'Remind me to stretch in 20 minutes', 'Explain how a planetary gear works']

function Done(): React.JSX.Element {
  const ready = useSystem((state) => state.provider?.activeModel !== null && state.provider?.activeModel !== undefined)
  return (
    <>
      <p>Everything you chose is in Settings, and you can run this setup again from there. Here are a few things to start with.</p>
      <ul className="space-y-2">
        {IDEAS.slice(0, ready ? 4 : 3).map((idea) => (
          <li key={idea}>
            <button
              type="button"
              onClick={() =>
                leave(() => {
                  useUi.getState().go(idea.startsWith('Create') ? 'studio' : 'dashboard')
                  useChat.getState().setDraft(idea)
                })
              }
              className="w-full rounded-xl border border-line px-4 py-2.5 text-left transition hover:border-cyan/60 hover:bg-raised"
            >
              {idea}
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-mute">
        A click puts it in the message box, and you send it.{ready ? '' : ' These work without an AI model. For real conversations, set up Ollama or a paid service.'}
      </p>
    </>
  )
}

const FIRST = { title: 'Hello, I’m JAY', name: 'You', Body: Welcome }
const STEPS = [
  FIRST,
  { title: 'Online account and plan', name: 'Account', Body: Account },
  { title: 'What stays private', name: 'Privacy', Body: Privacy },
  { title: 'An AI of your own', name: 'AI', Body: LocalAi },
  { title: 'Talking with me', name: 'Voice', Body: Voice },
  { title: 'Seeing and hands', name: 'Camera', Body: Camera },
  { title: 'That’s it', name: 'Done', Body: Done }
]

/** Going on without picking anything means Community. */
async function settle(): Promise<void> {
  const { state, choose } = useAccount.getState()
  if (state && (state.choice === null || state.mustChoose)) await choose({ plan: 'community', billing: 'monthly' })
}

/** Closes the setup for good, then goes where the user wanted to go. */
function leave(then?: () => void): void {
  void settle()
    .then(() => useSystem.getState().updateSettings({ setupDone: true }))
    .then(then)
}

/** The first thing a new user sees. Every step can be skipped, and everything in it is in Settings too. */
export function SetupWizard(): React.JSX.Element {
  const [step, setStep] = useState(0)
  const titleRef = useRef<HTMLHeadingElement>(null)
  // Screen readers and the keyboard start at the top of each step.
  useEffect(() => titleRef.current?.focus(), [step])
  const { title, Body } = STEPS[step] ?? FIRST
  const last = step === STEPS.length - 1
  const account = useAccount((store) => store.state)
  const busy = useAccount((store) => store.busy !== null)
  const isAccount = Body === Account
  const next = async (): Promise<void> => {
    if (last) return leave()
    if (isAccount) await settle()
    setStep(step + 1)
  }
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-abyss/85 p-5 backdrop-blur-md">
      <section role="dialog" aria-modal="true" aria-labelledby="setup-title" className="flex max-h-full w-full max-w-2xl animate-enter flex-col rounded-2xl border border-line bg-hull">
        <ol aria-label="Steps" className="flex gap-2 px-7 pt-6">
          {STEPS.map(({ name }, index) => (
            <li key={name} aria-current={index === step ? 'step' : undefined} className={`flex-1 border-t-2 pt-1.5 text-sm transition-colors ${index <= step ? 'border-cyan' : 'border-line'} ${index === step ? 'text-ink' : 'text-mute'}`}>
              {name}
            </li>
          ))}
        </ol>
        <h2 id="setup-title" ref={titleRef} tabIndex={-1} className="px-7 pt-5 pb-2 font-wide text-2xl font-semibold outline-none">
          {title}
        </h2>
        <div key={step} className="min-h-0 flex-1 animate-enter space-y-5 overflow-y-auto px-7 pt-2 pb-5">
          <Body />
        </div>
        <footer className="flex items-center gap-2 border-t border-line px-7 py-4">
          {!last && (
            <button type="button" onClick={() => leave()} className="mr-auto rounded-lg px-2 py-1.5 text-mute transition hover:text-ink">
              Skip setup
            </button>
          )}
          {step > 0 && (
            <Button className={last ? 'mr-auto' : ''} onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
          <Button primary={!isAccount || !account?.mustChoose} disabled={isAccount && (busy || account?.mustChoose)} onClick={() => void next()}>
            {last ? 'Start' : isAccount && account?.email === null ? 'Go on without' : 'Next'}
          </Button>
        </footer>
      </section>
    </div>
  )
}
