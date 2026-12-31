import { useEffect, useState } from 'react'
import type { WorkReply } from '@shared/engineering'
import { ODD_ANSWER, type OnlineEvent } from '@shared/online'
import { accessFor } from '@shared/plans'
import { PASSWORD, passwordProblem } from '@shared/security'
import { Button } from '@/components/Button'
import { Group } from '@/components/Group'
import { Page } from '@/components/Page'
import { Devices } from '@/features/account/Devices'
import { Plans } from '@/features/account/Plans'
import { TeamPanel } from '@/features/account/TeamPanel'
import { OnlineEvents } from '@/features/account/OnlineEvents'
import { OwnerForm } from '@/features/admin/OwnerSetup'
import { Confirm } from '@/features/security/Confirm'
import { PasswordField } from '@/features/security/PasswordField'
import { RecoveryCode } from '@/features/security/RecoveryCode'
import { server, type Me } from './server'

type Said = { text: string; good: boolean } | null
const Saying = ({ said }: { said: Said }): React.JSX.Element | null => said && <p role={said.good ? 'status' : 'alert'} className={said.good ? 'text-cyan' : 'text-amber'}>{said.text}</p>

function NewPassword({ email }: { email: string }): React.JSX.Element {
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Said>(null)
  const problem = passwordProblem(next, email)
  const send = async (): Promise<void> => {
    setBusy(true)
    const reply = await server.setPassword({ password: old, next })
    setBusy(false)
    setOld('')
    if (reply.ok) {
      setNext('')
      setAgain('')
    }
    setSaid(reply.ok ? { text: 'Changed. Your other devices are signed out. JAY on your computers asks once for the old password, to unlock the work there.', good: true } : { text: reply.message, good: false })
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      className="space-y-3"
    >
      <PasswordField label="Password now" value={old} onChange={setOld} autoComplete="current-password" />
      <PasswordField label="New password" value={next} onChange={setNext} autoComplete="new-password" hint={(next !== '' && problem) || `At least ${PASSWORD.min} characters. A few unrelated words work well.`} />
      <PasswordField label="New password again" value={again} onChange={setAgain} autoComplete="new-password" {...(again !== '' && again !== next ? { hint: 'The two aren’t the same yet.' } : {})} />
      <Saying said={said} />
      <Button primary type="submit" disabled={busy || old === '' || problem !== null || next !== again}>
        Change password
      </Button>
    </form>
  )
}

interface Props {
  me: Me
  /** Asks the server again who this is. */
  onChange: () => Promise<void>
  onGone: () => void
}

/** Someone's own online account. */
export function AccountPage({ me, onChange, onGone }: Props): React.JSX.Element {
  const [said, setSaid] = useState<Said>(null)
  const [events, setEvents] = useState<OnlineEvent[] | null>(null)
  const [asking, setAsking] = useState<'code' | 'delete' | 'owner' | null>(null)
  const [code, setCode] = useState('')
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    void server.activity().then((reply) => setEvents(reply.ok ? reply.value : []))
  }, [])
  const role = me.standing?.role ?? null
  const access = accessFor({ now: Date.now(), standing: me.standing, picked: me.picked ?? 'community' })
  const leaveFor = async (page: Promise<WorkReply<string>>): Promise<void> => {
    setLeaving(true)
    const reply = await page
    if (reply.ok && /^https:\/\/(checkout|billing)\.stripe\.com\//.test(reply.value)) return location.assign(reply.value)
    setLeaving(false)
    setSaid({ text: reply.ok ? ODD_ANSWER : reply.message, good: false })
  }
  const mail = async (): Promise<void> => {
    const reply = await server.sendLink({ email: me.email, forgot: false, remember: true })
    setSaid(reply.ok ? { text: 'A link is on its way. Open it in this browser.', good: true } : { text: reply.message, good: false })
  }
  const run = async (work: Promise<WorkReply<unknown>>, done: () => unknown): Promise<void> => {
    const reply = await work
    if (reply.ok) await done()
    else setSaid({ text: reply.message, good: false })
  }
  return (
    <Page title="Your account" description="The same on every computer. Your projects and files aren’t here: they stay on the computer you made them on, unless you switch on the cloud copy in JAY.">
      <Group>
        <p className="break-all select-text">{me.email}</p>
        {me.confirmed ? (
          <p className="text-mute">Your email is confirmed.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-mute">Nobody has checked yet that this email is yours. Confirm it, so that a link can help if you ever forget your password.</p>
            <Button onClick={() => void mail()}>Confirm by email</Button>
          </div>
        )}
        <Saying said={said} />
      </Group>
      <Group title="Your plan" {...(access.mayPick ? { about: 'While plans are free, you pick one in JAY itself, under Settings, Online account and plans.' } : {})}>
        <Plans access={access} current={access.plan} signedIn waits={leaving} onBuy={(plan, billing) => void leaveFor(server.buy({ plan, billing }))} onManage={() => void leaveFor(server.manage())} />
      </Group>
      <Group title="Team">
        <TeamPanel ask={server.team} onChange={onChange} isPaying={access.subscription !== null} />
      </Group>
      <Group title="Where you’re signed in">
        <Devices load={server.sessions} end={server.endSession} />
        <Button onClick={() => void run(server.signOutAll(), onGone)}>Sign out on all devices</Button>
        <label className="block">
          Stay signed in, where you chose “Remember me”
          <select value={me.stayDays} onChange={(event) => void run(server.stay(Number(event.target.value)), onChange)} className="field mt-1.5">
            <option value={1}>1 day without use</option>
            <option value={7}>7 days without use</option>
            <option value={30}>30 days without use</option>
          </select>
          <span className="mt-1.5 block text-sm text-mute">Counts from your next sign-in. After 180 days you enter your password again in any case.</span>
        </label>
      </Group>
      <Group title="Password">
        {me.hasPassword ? <NewPassword email={me.email} /> : <p>You came through Google or Apple, so there is none yet. JAY on a computer needs one, because it locks your work there. Sign out, then use “Forgot password?” to set one.</p>}
      </Group>
      {me.hasPassword && (
        <Group title="Recovery code" about="Make a new one if you lost yours or someone may have seen it. The old one stops working. JAY on each computer has a code of its own for the work there.">
          {code ? (
            <RecoveryCode code={code} scope="online" onDone={() => setCode('')} />
          ) : asking === 'code' ? (
            <Confirm
              pending={{ title: 'Make a new recovery code?', detail: 'The old one stops working at once.', yes: 'Make a new code', run: server.newCode }}
              onCancel={() => setAsking(null)}
              onDone={(next) => {
                setAsking(null)
                setCode(next)
              }}
            />
          ) : (
            <Button onClick={() => setAsking('code')}>Make a new code</Button>
          )}
        </Group>
      )}
      <Group title="Activity" about="What happened with this account. If you don’t recognise something, change your password.">
        {events ? <OnlineEvents own label="Your activity" events={events} /> : <p className="text-mute">Loading…</p>}
      </Group>
      {role !== 'owner' && (
        <Group title="Owner of JAY">
          {asking === 'owner' ? <OwnerForm onCancel={() => setAsking(null)} onDone={onChange} /> : <Button onClick={() => setAsking('owner')}>I run JAY’s Supabase project</Button>}
        </Group>
      )}
      <Group title="Delete account" about="Deletes this online account and its cloud copy for good. A plan you pay for ends at once, without money back for the rest of its period. Your work on your own computers stays there.">
        {role === 'owner' ? (
          <p>The owner’s account can’t be deleted here. Someone else has to become the owner first.</p>
        ) : asking === 'delete' ? (
          <Confirm pending={{ title: 'Delete your online account for good?', detail: 'Nobody can bring it back.', yes: 'Delete for good', run: server.delete }} onCancel={() => setAsking(null)} onDone={onGone} />
        ) : (
          <Button onClick={() => setAsking('delete')}>Delete my online account</Button>
        )}
      </Group>
    </Page>
  )
}
