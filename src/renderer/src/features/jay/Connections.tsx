import { isLocalEndpoint } from '@shared/endpoint'
import { LocalModelSelect, SmartModelSelect } from '@/components/ModelSelect'
import { currentSeating, listFormat, reachOf } from '@/lib/modes'
import type { Mode } from '@shared/types'
import { useSystem } from '@/stores/system'
import { useUi, type SettingsTab } from '@/stores/ui'

function Row({ name, role, children }: { name: string; role: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <li className="flex h-9 items-center justify-between gap-3">
      <span className="whitespace-nowrap">
        {name} <span className="text-sm text-mute">{role}</span>
      </span>
      {children}
    </li>
  )
}

/** Links to Settings, because that is where a missing connection gets fixed. */
function Missing({ tab, children }: { tab: SettingsTab; children: string }): React.JSX.Element {
  const open = useUi((state) => state.openSettings)
  return (
    <button
      type="button"
      onClick={() => open(tab)}
      className="truncate text-sm text-amber underline-offset-3 hover:underline"
    >
      {children}
    </button>
  )
}

const NAMES: Record<Mode, string> = { eco: 'Ollama', smart: 'Smart', council: 'Council' }
const SELECT = 'w-auto! min-w-0 truncate py-1! text-sm'

const where = (endpoint: string): string =>
  isLocalEndpoint(endpoint) ? 'On this computer' : new URL(endpoint).host

export function Connections(): React.JSX.Element {
  const provider = useSystem((state) => state.provider)
  const voice = useSystem((state) => state.voice)
  const settings = useSystem((state) => state.settings)
  const { mode, localOnly } = settings
  /** Another computer's address, which local-only mode doesn't call. */
  const isBlocked = (endpoint: string): boolean => localOnly && !isLocalEndpoint(endpoint)
  const { recogniser } = settings.voice
  const { companies, always } = reachOf(settings, provider)
  const seats = currentSeating(settings, provider).members.length

  return (
    <ul aria-label="AI connections">
      <Row name={NAMES[mode]} role="chat">
        {mode === 'council' && provider?.activeModel ? (
          <button
            type="button"
            onClick={() => useUi.getState().go('council')}
            className="truncate text-sm text-cyan underline-offset-3 hover:underline"
          >
            {seats} {seats === 1 ? 'seat' : 'seats'} filled
          </button>
        ) : provider?.activeModel ? (
          mode === 'smart' ? (
            <SmartModelSelect label="Chat model" className={SELECT} />
          ) : (
            <LocalModelSelect label="Chat model" className={SELECT} />
          )
        ) : (
          provider && <Missing tab="local">{provider.online ? 'No models installed' : isBlocked(settings.endpoint) ? 'Off in local-only mode' : 'Not running'}</Missing>
        )}
      </Row>
      {companies.length > 0 && (
        <li className="animate-enter pb-1 text-sm text-mute">
          This chat {always ? 'is' : 'may be'} sent to {listFormat.format(companies)}.
        </li>
      )}
      <Row name="Whisper" role="speech">
        {!voice ? null : recogniser === 'server' ? (
          voice.serverOnline ? (
            <span className="truncate text-sm text-mute">{where(settings.speechEndpoint)}</span>
          ) : (
            <Missing tab="voice">{isBlocked(settings.speechEndpoint) ? 'Off in local-only mode' : 'Not running'}</Missing>
          )
        ) : voice.installed.includes(recogniser) ? (
          <span className="truncate text-sm text-mute">On this computer</span>
        ) : (
          <Missing tab="voice">Not downloaded</Missing>
        )}
      </Row>
    </ul>
  )
}
