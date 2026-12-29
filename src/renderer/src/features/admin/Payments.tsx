import { useState } from 'react'
import type { AdminOverview } from '@shared/admin'
import { Button } from '@/components/Button'
import { Group } from '@/components/Group'
import { Confirm } from '../security/Confirm'
import { act } from './AdminView'

/** Whether JAY takes money. Only the owner can change it, and the server checks that again. */
export function Payments({ overview, onChange }: { overview: AdminOverview; onChange: (overview: AdminOverview) => void }): React.JSX.Element {
  const { role, selling, sellerKey, paying } = overview
  const [asking, setAsking] = useState<'start' | 'stop' | null>(null)
  const isReal = sellerKey === 'live'
  const words =
    asking === 'stop'
      ? { title: 'Stop taking payments?', detail: `Nobody can buy a plan any more, and the rule below decides who gets one for free.${selling === 'live' && paying > 0 ? ' Running subscriptions go on being charged until you or they end them in Stripe.' : ''}`, yes: 'Stop' }
      : isReal
        ? { title: 'Take real payments?', detail: 'From now on, Maker and Professional cost money. Everyone who picked them for free goes back to Community within about an hour, except people you gave a plan. Nobody is charged without subscribing on Stripe’s page.', yes: 'Take payments' }
        : { title: 'Try the payments out?', detail: 'Your key is a test key, so no money moves. Only administrators see the payment buttons, and nothing changes for anyone else.', yes: 'Try it out' }
  const state =
    selling === 'live'
      ? 'JAY takes real payments for Maker and Professional.'
      : selling === 'test'
        ? 'Payments are being tried out with made-up cards. Only administrators see them, and plans stay free for everyone else.'
        : 'Nobody is charged.'
  const mayStart = sellerKey !== null && selling !== sellerKey
  return (
    <Group title="Payments">
      <p className={selling === 'live' ? 'text-cyan' : ''}>{state}</p>
      {sellerKey === null && (
        <p className="text-mute">
          To sell plans, the server needs the secret key of a Stripe account. Save it in the Supabase dashboard under Edge Functions, Secrets, with the name <code className="select-text">STRIPE_SECRET_KEY</code>. Never put it into JAY or into a message.
        </p>
      )}
      {selling !== null && sellerKey !== null && selling !== sellerKey && <p className="text-amber">The server’s key is now {isReal ? 'the real one' : 'a test key'}, so buying is closed until you start again.</p>}
      {role !== 'owner' ? (
        <p className="text-mute">Only the owner can start or stop this.</p>
      ) : asking ? (
        <Confirm
          key={asking}
          pending={{ ...words, run: (password) => act({ type: 'sell', on: asking === 'start' }, password) }}
          label="The password of your online account"
          onCancel={() => setAsking(null)}
          onDone={(next) => {
            setAsking(null)
            onChange(next)
          }}
        />
      ) : (
        <div className="flex flex-wrap gap-3">
          {mayStart && (
            <Button primary onClick={() => setAsking('start')}>
              {isReal ? 'Take real payments' : 'Try the payments out'}
            </Button>
          )}
          {selling !== null && <Button onClick={() => setAsking('stop')}>Stop taking payments</Button>}
        </div>
      )}
    </Group>
  )
}
