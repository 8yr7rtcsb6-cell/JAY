import { useEffect } from 'react'
import { Page } from '@/components/Page'
import { Switch } from '@/components/Switch'
import { useCloud } from '@/stores/cloud'
import { useSystem } from '@/stores/system'
import { Services } from './Services'
import { Spending } from './Spending'

export function ShareMemories(): React.JSX.Element {
  const share = useSystem((state) => state.settings.shareMemories)
  const update = useSystem((state) => state.updateSettings)
  return (
    <Switch
      label="Share my memories with paid AI services"
      hint="Off means only local models see what’s on your Memory page."
      checked={share}
      onChange={(shareMemories) => void update({ shareMemories })}
    />
  )
}

export function ConnectionsView(): React.JSX.Element | null {
  const state = useCloud((store) => store.state)
  // Loaded here rather than at startup, because asking for the keychain can show a system prompt.
  useEffect(() => void useCloud.getState().refresh(), [])
  if (!state) return null
  return (
    <Page
      title="Connections"
      description="Use paid AI services with your own API keys. This is optional: JAY’s local models stay free and private."
    >
      <div className="max-w-3xl">
        <Services state={state} />
        <Spending state={state} />
        <section aria-label="Privacy" className="space-y-3 border-t border-line py-6">
          <h3 className="font-wide text-lg font-semibold">Privacy</h3>
          <p className="text-mute">
            A conversation is sent to a service only when you pick its model, seat it in the council, or authorise it
            for Smart Mode. In Eco Mode nothing is sent.
          </p>
          <ShareMemories />
        </section>
      </div>
    </Page>
  )
}
