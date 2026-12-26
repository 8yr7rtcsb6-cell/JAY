import { useState } from 'react'
import { INTEGRATION_IDS, INTEGRATIONS, NOTICE_MAX, type AdminOverview, type AppSettings } from '@shared/admin'
import { PREMIUM, PREMIUM_IDS, PRICES, priceText } from '@shared/plans'
import { CLOUD_PROVIDERS } from '@shared/providers'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'
import { Group } from '@/components/Group'
import { Confirm } from '../security/Confirm'
import { act } from './AdminView'

const toggled = <T,>(list: readonly T[], item: T, isIn: boolean): T[] => (isIn ? [...list.filter((other) => other !== item), item] : list.filter((other) => other !== item))
/** The order in which things were switched says nothing. */
const plain = (settings: AppSettings): string => JSON.stringify([settings.openProfessional, settings.community.toSorted(), settings.blockedProviders.toSorted(), settings.blockedIntegrations.toSorted(), settings.notice.trim()])

export function AppRules({ saved, onChange }: { saved: AppSettings; onChange: (overview: AdminOverview) => void }): React.JSX.Element {
  const [draft, setDraft] = useState(saved)
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState(false)
  const change = (next: Partial<AppSettings>): void => {
    setDone(false)
    setDraft({ ...draft, ...next })
  }
  const isChanged = plain(draft) !== plain(saved)
  return (
    <>
      <p className="mb-6 text-mute">These hold for everyone who is signed in online. Their JAY asks once an hour and when it starts. People without an online account keep JAY as it comes.</p>
      <Group title="Community and Professional" about={`Professional is meant to cost ${priceText(PRICES.monthly)} a month or ${priceText(PRICES.annual)} a year. Nobody is charged in this release, and prices are part of the program, not a setting.`}>
        <Switch label="Anyone may pick Professional for free" hint="Switched off, only people you give it to have it." checked={draft.openProfessional} onChange={(openProfessional) => change({ openProfessional })} />
        <fieldset className="space-y-3">
          <legend className="mb-2 font-medium">Community also gets</legend>
          {PREMIUM_IDS.filter((id) => PREMIUM[id].ready).map((id) => (
            <Switch key={id} label={PREMIUM[id].name} hint={PREMIUM[id].about} checked={draft.community.includes(id)} onChange={(isIn) => change({ community: toggled(draft.community, id, isIn) })} />
          ))}
        </fieldset>
      </Group>
      <Group title="AI services" about="Switched off here, nobody can use a service in JAY, not even with their own key. The key stays on their computer.">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
          {CLOUD_PROVIDERS.map(({ id, name }) => (
            <Switch key={id} label={name} checked={!draft.blockedProviders.includes(id)} onChange={(isOn) => change({ blockedProviders: toggled(draft.blockedProviders, id, !isOn) })} />
          ))}
        </div>
      </Group>
      <Group title="Integrations">
        {INTEGRATION_IDS.map((id) => (
          <Switch key={id} label={INTEGRATIONS[id].name} hint={INTEGRATIONS[id].about} checked={!draft.blockedIntegrations.includes(id)} onChange={(isOn) => change({ blockedIntegrations: toggled(draft.blockedIntegrations, id, !isOn) })} />
        ))}
      </Group>
      <Group title="Message to everyone">
        <label className="block">
          Shown at the top of JAY, empty for none
          <textarea value={draft.notice} maxLength={NOTICE_MAX} rows={2} onChange={(event) => change({ notice: event.target.value })} className="field mt-1.5" />
        </label>
      </Group>
      {asking ? (
        <Confirm
          pending={{ title: 'Change JAY for everyone?', detail: 'Everyone who is signed in online gets this within about an hour.', yes: 'Change it', run: (password) => act({ type: 'settings', settings: { ...draft, notice: draft.notice.trim() } }, password) }}
          label="The password of your online account"
          onCancel={() => setAsking(false)}
          onDone={(overview) => {
            setAsking(false)
            setDone(true)
            setDraft(overview.settings)
            onChange(overview)
          }}
        />
      ) : (
        <div className="flex items-center gap-3">
          <Button primary disabled={!isChanged} onClick={() => setAsking(true)}>
            Save changes
          </Button>
          {isChanged && <Button onClick={() => setDraft(saved)}>Undo</Button>}
          {done && !isChanged && <span role="status" className="text-mute">Saved.</span>}
        </div>
      )}
    </>
  )
}
