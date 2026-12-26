import { useEffect } from 'react'
import { KIND_NAMES } from '@shared/library'
import type { CollectionName } from '@shared/types'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'
import { formatWhen } from '@/lib/time'
import { useCloudCopy } from '@/stores/cloudCopy'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'
import { Group } from './fields'

const ORDER: CollectionName[] = ['memories', 'conversations', 'projects', 'designs', 'councils']

function Kinds(): React.JSX.Element {
  const cloudCopy = useSystem((state) => state.settings.cloudCopy)
  const update = useSystem((state) => state.updateSettings)
  const { kinds } = cloudCopy
  return (
    <fieldset>
      <legend className="mb-2">What goes along</legend>
      <div className="space-y-2">
        {ORDER.map((kind) => (
          <label key={kind} className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={kinds.includes(kind)}
              onChange={(event) => void update({ cloudCopy: { ...cloudCopy, kinds: event.target.checked ? [...kinds, kind] : kinds.filter((entry) => entry !== kind) } })}
              className="size-4 accent-cyan"
            />
            <span className="first-letter:uppercase">{KIND_NAMES[kind].many}</span>
          </label>
        ))}
      </div>
      <p className="mt-2 text-sm text-mute">Unticking one stops it from being sent. What is in the cloud already stays until you delete the cloud copy.</p>
    </fieldset>
  )
}

/** The library's copy in Supabase: off until the user signs in and switches it on. */
export function CloudCopySettings(): React.JSX.Element {
  const { state, busy, notice, load, sync, erase } = useCloudCopy()
  const { localOnly, cloudCopy } = useSystem((store) => store.settings)
  const update = useSystem((store) => store.updateSettings)
  useEffect(() => void load(), [load])
  return (
    <>
      <Group>
        <p>
          JAY works from its own file on this computer, with or without the internet. If you like, it also keeps a copy in JAY’s Supabase project, so your other computers have
          the same library.
        </p>
        {localOnly ? (
          <p role="status" className="rounded-xl border border-line bg-hull px-4 py-3">
            Local-only mode is on, so nothing is copied.{' '}
            <button type="button" onClick={() => useUi.getState().openSettings('privacy')} className="text-cyan underline-offset-3 hover:underline">
              Change
            </button>
          </p>
        ) : state && state.account !== null ? (
          <>
            <p>
              Signed in{state.account && <> as <span className="select-text">{state.account}</span></>}.{' '}
              <span className="text-mute">{busy === 'sync' ? 'Syncing' : state.at ? `Up to date ${formatWhen(state.at)}.` : 'Not synced since JAY started.'}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button primary disabled={busy !== null} onClick={() => void sync()}>
                Sync now
              </Button>
            </div>
            <Switch
              label="Keep the copy up to date by itself"
              hint="A few seconds after a change, and every five minutes."
              checked={cloudCopy.auto}
              onChange={(auto) => {
                void update({ cloudCopy: { ...cloudCopy, auto } })
                if (auto) void sync()
              }}
            />
          </>
        ) : (
          state && (
            <>
              <p className="text-mute">The copy belongs to an account, so sign in first. Nothing is copied until you switch it on here.</p>
              <Button primary onClick={() => useUi.getState().openSettings('plans')}>
                Sign in
              </Button>
            </>
          )
        )}
        {notice && (
          <p role={notice.good ? 'status' : 'alert'} className={`select-text ${notice.good ? 'text-mute' : 'text-amber'}`}>
            {notice.text}
          </p>
        )}
      </Group>
      <Group>
        <Kinds />
        <div className="space-y-2 text-sm text-mute">
          <p>
            Never copied: API keys, settings, machines, imported 3D model and STEP files, older versions, and the bin. A scene that uses an imported model shows a gap on a
            computer that doesn’t have the file.
          </p>
          <p>
            The copy is encrypted on its way and on Supabase’s disks, and only your account can read it through the app. Whoever runs JAY’s Supabase project can read it too.
          </p>
          <p>If two computers change the same thing before they sync, you keep both.</p>
        </div>
        {state && state.account !== null && !localOnly && (
          <Button disabled={busy !== null} onClick={() => void erase()}>
            Delete the cloud copy
          </Button>
        )}
      </Group>
    </>
  )
}
