import { useEffect, useRef } from 'react'
import { Button } from '@/components/Button'
import { Page } from '@/components/Page'
import { Switch } from '@/components/Switch'
import { Services } from '@/features/connections/Services'
import { Spending } from '@/features/connections/Spending'
import { ResolutionSelect } from '@/features/vision/CameraControls'
import { useCloud } from '@/stores/cloud'
import { useSystem } from '@/stores/system'
import { useUi, type SettingsTab } from '@/stores/ui'
import { About } from './About'
import { CloudCopySettings } from './CloudCopySettings'
import { CameraTest, MicrophoneTest } from './DeviceTests'
import { DeviceField, EndpointField, Group } from './fields'
import { GestureSettings } from './GestureSettings'
import { LocalAi } from './LocalAi'
import { LookSettings, QualitySettings } from './LookSettings'
import { MachineSettings } from './MachineSettings'
import { MemorySettings } from './MemorySettings'
import { PersonalitySettings } from './PersonalitySettings'
import { PlanSettings } from './PlanSettings'
import { PrivacySettings } from './PrivacySettings'
import { SecuritySettings } from './SecuritySettings'
import { ShortcutSettings } from './ShortcutSettings'
import { ToolSettings } from './ToolSettings'
import { VoiceSettings } from './VoiceSettings'

const TABS: { group: string; tabs: { id: SettingsTab; label: string }[] }[] = [
  { group: 'AI', tabs: [{ id: 'services', label: 'Services and keys' }, { id: 'spending', label: 'Usage and limits' }, { id: 'local', label: 'Local AI' }, { id: 'personality', label: 'Personality' }] },
  { group: 'Devices', tabs: [{ id: 'voice', label: 'Voice' }, { id: 'camera', label: 'Camera' }, { id: 'hands', label: 'Gestures' }, { id: 'machines', label: 'Machines' }, { id: 'tools', label: 'Engineering' }] },
  { group: 'Interface', tabs: [{ id: 'look', label: 'Appearance' }, { id: 'quality', label: '3D quality' }, { id: 'shortcuts', label: 'Shortcuts' }] },
  { group: 'Data', tabs: [{ id: 'memory', label: 'Memory' }, { id: 'copy', label: 'Cloud copy' }, { id: 'privacy', label: 'Privacy' }] },
  { group: 'JAY', tabs: [{ id: 'security', label: 'Your account' }, { id: 'plans', label: 'Online account and plans' }, { id: 'about', label: 'About and help' }] }
]
const ALL = TABS.flatMap(({ tabs }) => tabs)

function CameraSettings(): React.JSX.Element {
  const mirrored = useSystem((state) => state.settings.cameraMirrored)
  const update = useSystem((state) => state.updateSettings)
  return (
    <Group>
      <DeviceField label="Camera" kind="videoinput" setting="cameraId" />
      <label className="block">
        Resolution
        <ResolutionSelect className="mt-1.5" />
      </label>
      <Switch
        label="Mirror the picture"
        hint="Models always get it unmirrored, so they can read text."
        checked={mirrored}
        onChange={(cameraMirrored) => void update({ cameraMirrored })}
      />
      <CameraTest />
      <p className="text-sm text-mute">
        Video stays on this computer and isn’t recorded. A model only sees pictures you add to a message with “Show JAY”, and you choose which model each time.
      </p>
    </Group>
  )
}

function Voice(): React.JSX.Element {
  const online = useSystem((state) => state.voice?.serverOnline ?? false)
  return (
    <Group>
      <VoiceSettings
        microphone={
          <>
            <DeviceField label="Microphone" kind="audioinput" setting="microphoneId" />
            <MicrophoneTest />
          </>
        }
        serverField={<EndpointField label="Whisper address" setting="speechEndpoint" online={online} />}
      />
    </Group>
  )
}

function Paid({ tab }: { tab: 'services' | 'spending' }): React.JSX.Element | null {
  const state = useCloud((store) => store.state)
  // Loaded here rather than at startup, because asking for the keychain can show a system prompt.
  useEffect(() => void useCloud.getState().refresh(), [])
  if (!state) return null
  return tab === 'services' ? <Services state={state} /> : <Spending state={state} />
}

function Content({ tab }: { tab: SettingsTab }): React.JSX.Element {
  switch (tab) {
    case 'services':
    case 'spending':
      return <Paid tab={tab} />
    case 'local':
      return <LocalAi />
    case 'personality':
      return <PersonalitySettings />
    case 'voice':
      return <Voice />
    case 'camera':
      return <CameraSettings />
    case 'hands':
      return <GestureSettings />
    case 'look':
      return <LookSettings />
    case 'quality':
      return <QualitySettings />
    case 'machines':
      return <MachineSettings />
    case 'tools':
      return (
        <Group>
          <ToolSettings />
        </Group>
      )
    case 'memory':
      return <MemorySettings />
    case 'copy':
      return <CloudCopySettings />
    case 'privacy':
      return <PrivacySettings />
    case 'plans':
      return <PlanSettings />
    case 'about':
      return <About />
    case 'security':
      return <SecuritySettings />
    case 'shortcuts':
      return <ShortcutSettings />
  }
}

export function SettingsView(): React.JSX.Element {
  const tab = useUi((state) => state.settingsTab)
  const open = useUi((state) => state.openSettings)
  const topRef = useRef<HTMLHeadingElement>(null)
  // Another part starts at its top, not where the last one was left.
  useEffect(() => void topRef.current?.parentElement?.scrollTo(0, 0), [tab])
  return (
    <Page
      title="Settings"
      description="Changes apply straight away."
      action={
        <Button className="shrink-0" onClick={() => void useSystem.getState().updateSettings({ setupDone: false })}>
          Run setup again
        </Button>
      }
    >
      <div className="@container h-full">
        <div className="flex h-full flex-col gap-5 @xl:flex-row @xl:gap-8">
          <nav aria-label="Settings" className="hidden w-48 shrink-0 space-y-4 overflow-y-auto border-r border-line pr-4 @xl:block">
            {TABS.map(({ group, tabs }) => (
              <div key={group}>
                <h3 className="mb-1 px-2.5 text-sm text-mute">{group}</h3>
                {tabs.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={tab === id ? 'page' : undefined}
                    onClick={() => open(id)}
                    className="block w-full rounded-lg px-2.5 py-1.5 text-left transition hover:bg-raised aria-[current]:bg-cyan/15 aria-[current]:text-cyan"
                  >
                    {label}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <select aria-label="Part of Settings" value={tab} onChange={(event) => open(event.target.value as SettingsTab)} className="field shrink-0 @xl:hidden">
            {TABS.map(({ group, tabs }) => (
              <optgroup key={group} label={group}>
                {tabs.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-1 pb-4">
            <h3 ref={topRef} className="mb-5 font-wide text-xl font-semibold">
              {ALL.find(({ id }) => id === tab)?.label}
            </h3>
            <div key={tab} className="max-w-xl animate-enter">
              <Content tab={tab} />
            </div>
          </div>
        </div>
      </div>
    </Page>
  )
}
