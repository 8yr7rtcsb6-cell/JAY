import { useEffect } from 'react'
import { isLocalEndpoint } from '@shared/endpoint'
import { listFormat } from '@/lib/modes'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'
import { ShareMemories } from '@/features/connections/ConnectionsView'
import { useCloudCopy } from '@/stores/cloudCopy'
import { sitesOf, useSkills } from '@/stores/skills'
import { useSystem } from '@/stores/system'
import { useUi, type SettingsTab } from '@/stores/ui'
import { Group } from './fields'

export function LocalOnlySwitch(): React.JSX.Element {
  const localOnly = useSystem((state) => state.settings.localOnly)
  const update = useSystem((state) => state.updateSettings)
  return (
    <Switch
      label="Local-only mode"
      hint="JAY sends nothing over the internet: no paid AI, no online account or cloud copy, no downloads, no websites or web searches, and no Ollama or Whisper on another computer. What is running stops."
      checked={localOnly}
      onChange={(next) => void update({ localOnly: next })}
    />
  )
}

function Way({ name, tab, children }: { name: string; tab?: SettingsTab; children: string }): React.JSX.Element {
  return (
    <li className="flex items-baseline justify-between gap-4 py-2.5">
      <span>
        {name}
        <span className="block text-sm text-mute">{children}</span>
      </span>
      {tab && (
        <button type="button" aria-label={`Settings for ${name}`} onClick={() => useUi.getState().openSettings(tab)} className="shrink-0 text-sm text-cyan underline-offset-3 hover:underline">
          Change
        </button>
      )}
    </li>
  )
}

/** Says what really holds right now, not what could be. */
function WaysOut(): React.JSX.Element {
  const { localOnly, autoUpdate, mode, endpoint, speechEndpoint, voice, cloudCopy } = useSystem((state) => state.settings)
  const paid = useSystem((state) => state.provider?.cloud.length ?? 0)
  const account = useCloudCopy((state) => state.state?.account)
  const skills = useSkills((state) => state.skills)
  const skillSites = sitesOf(skills)
  useEffect(() => void useCloudCopy.getState().load(), [])
  const away = [!isLocalEndpoint(endpoint) && 'Ollama', voice.recogniser === 'server' && !isLocalEndpoint(speechEndpoint) && 'Whisper'].filter((name) => name !== false)
  return (
    <ul className="divide-y divide-line border-y border-line">
      <Way name="Paid AI services" tab="services">
        {localOnly ? 'Blocked.' : mode === 'eco' ? 'Not used in Eco Mode.' : paid === 0 ? 'None is ready to use.' : `${paid} ${paid === 1 ? 'model' : 'models'} can get your messages, as you chose.`}
      </Way>
      <Way name="Cloud copy" tab="copy">
        {localOnly ? 'Blocked.' : account === null || account === undefined ? 'Off. You aren’t signed in.' : cloudCopy.auto ? 'On. Goes to JAY’s Supabase project by itself.' : 'Only when you press Sync now.'}
      </Way>
      <Way name="Online account" tab="plans">
        {localOnly ? 'Blocked.' : account === null || account === undefined ? 'You have none here, or aren’t signed in.' : 'JAY’s server, which runs at Supabase, stores your email address, an Argon2id hash of your password, the plan you picked, where you’re signed in, and when. Of network addresses it keeps the first half, for 180 days. JAY asks it once an hour what JAY’s administrator decided about your plan. Administrators see your email, plan and last sign-in, never your work.'}
      </Way>
      <Way name="Local AI and speech" tab={away[0] === 'Whisper' ? 'voice' : 'local'}>
        {away.length === 0 ? 'Runs on this computer.' : localOnly ? `${listFormat.format(away)} on another computer: blocked.` : `${listFormat.format(away)} runs on another computer, which gets what you say to it.`}
      </Way>
      <Way name="Downloads and websites">{localOnly ? 'Blocked. Links you click still open in your browser.' : 'Only when you ask for one.'}</Way>
      <Way name="New versions of JAY" tab="about">{localOnly ? 'Blocked.' : autoUpdate ? 'JAY asks GitHub twice a day. GitHub sees your network address and JAY’s version, nothing else.' : 'Only when you press “Look now”.'}</Way>
      <Way name="ULTRON">{localOnly ? 'Stays here. Only models on this computer may investigate.' : 'Problems stay on this computer. If you let a paid model investigate one, it gets the error and parts of JAY’s own source.'}</Way>
      <Way name="Skills">
        {localOnly ? 'Blocked. Skills that need no website still run.' : skillSites.length > 0 ? `Your skills may contact ${listFormat.format(skillSites)}. New ones get packages from npm, which only sees their names and what JAY searches for.` : 'None of yours goes online. New ones get packages from npm, which only sees their names and what JAY searches for.'}
      </Way>
      <Way name="Machines" tab="machines">
        On your own network only.
      </Way>
      <Way name="Statistics and crash reports">JAY has none.</Way>
    </ul>
  )
}

export function PrivacySettings(): React.JSX.Element {
  const { allowCamera, allowMicrophone } = useSystem((state) => state.settings)
  const update = useSystem((state) => state.updateSettings)
  const go = useUi((state) => state.go)
  return (
    <>
      <Group>
        <LocalOnlySwitch />
        <Switch
          label="JAY may use the camera"
          hint="Video stays on this computer. A model only sees pictures you add to a message."
          checked={allowCamera}
          onChange={(next) => void update({ allowCamera: next })}
        />
        <Switch
          label="JAY may use the microphone"
          hint="Speech becomes text on this computer, and the sound isn’t kept."
          checked={allowMicrophone}
          onChange={(next) => void update({ allowMicrophone: next })}
        />
        <ShareMemories />
      </Group>
      <Group title="What can leave this computer now">
        <WaysOut />
      </Group>
      <Group title="Your data and permissions">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => go('memory')}>See or delete stored data</Button>
          <Button onClick={() => go('computer')}>Apps, folders and activity log</Button>
        </div>
      </Group>
    </>
  )
}
