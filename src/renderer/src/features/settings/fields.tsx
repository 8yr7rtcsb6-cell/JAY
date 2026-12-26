import { useEffect, useState } from 'react'
import { isLocalEndpoint, normalizeEndpoint } from '@shared/endpoint'
import { useDevices } from '@/lib/media'
import { useSystem } from '@/stores/system'

export function Group({ title, about, children }: { title?: string; about?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section aria-label={title} className="space-y-5 border-t border-line py-6 first:border-t-0 first:pt-0">
      {title && (
        <div>
          <h4 className="font-wide text-lg font-semibold">{title}</h4>
          {about && <p className="mt-1 text-mute">{about}</p>}
        </div>
      )}
      {children}
    </section>
  )
}

interface EndpointProps {
  label: string
  setting: 'endpoint' | 'speechEndpoint'
  online: boolean
}

/** The address of a server that runs on this computer or on another one of the user's. */
export function EndpointField({ label, setting, online }: EndpointProps): React.JSX.Element {
  const saved = useSystem((state) => state.settings[setting])
  const blocked = useSystem((state) => state.settings.localOnly) && !isLocalEndpoint(saved)
  const update = useSystem((state) => state.updateSettings)
  const [draft, setDraft] = useState(saved)
  const [invalid, setInvalid] = useState(false)
  useEffect(() => setDraft(saved), [saved])

  const save = (): void => {
    const next = normalizeEndpoint(draft)
    setInvalid(next === null)
    if (next === null) return
    setDraft(next)
    if (next !== saved) void update({ [setting]: next })
  }

  return (
    <label className="block">
      {label}
      <input
        value={draft}
        spellCheck={false}
        aria-invalid={invalid}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => event.key === 'Enter' && save()}
        className="field mt-1.5"
      />
      <span className={`mt-1.5 block text-sm ${invalid || blocked ? 'text-amber' : 'text-mute'}`}>
        {invalid
          ? 'Enter a full address, such as http://127.0.0.1:11434'
          : blocked
            ? 'This is another computer, so JAY doesn’t use it in local-only mode'
            : online
              ? 'Connected'
              : 'Nothing is answering at this address'}
      </span>
    </label>
  )
}

interface DeviceProps {
  label: string
  kind: 'videoinput' | 'audioinput'
  setting: 'cameraId' | 'microphoneId'
}

export function DeviceField({ label, kind, setting }: DeviceProps): React.JSX.Element {
  const devices = useDevices(kind)
  const saved = useSystem((state) => state.settings[setting])
  const update = useSystem((state) => state.updateSettings)
  return (
    <label className="block">
      {label}
      <select
        value={devices.some((device) => device.deviceId === saved) ? saved : ''}
        onChange={(event) => void update({ [setting]: event.target.value })}
        className="field mt-1.5"
      >
        <option value="">System default</option>
        {devices
          .filter((device) => device.deviceId !== 'default')
          .map((device, index) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label || `${label} ${index + 1}`}
            </option>
          ))}
      </select>
    </label>
  )
}
