import { useCallback, useEffect, useState } from 'react'
import type { WorkReply } from '@shared/engineering'
import { EVENTS, IDLE_CHOICES, ROLE_NAMES, type AccountInfo, type NamedEvent, type Policy, type SecurityOverview } from '@shared/security'
import { Button } from '@/components/Button'
import { Page } from '@/components/Page'
import { Switch } from '@/components/Switch'
import { usePolling } from '@/lib/usePolling'
import { useAuth } from '@/stores/auth'
import { EventList } from './EventList'
import { PasswordField } from './PasswordField'

const REFRESH_MS = 5000
const DAY_MS = 24 * 60 * 60_000
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const idleText = (minutes: number): string => (minutes < 60 ? `${minutes} minutes` : minutes === 60 ? 'an hour' : `${minutes / 60} hours`)

const VIEWS = [
  { id: 'all', label: 'Everything', has: () => true },
  { id: 'logins', label: 'Sign-ins', has: ({ type }: NamedEvent) => ['signed-in', 'signed-in-after-failures', 'signed-out', 'expired', 'recovered', 'created', 'online-in', 'online-out'].includes(type) },
  { id: 'failed', label: 'Failed attempts', has: ({ type }: NamedEvent) => ['sign-in-failed', 'sign-in-unknown', 'locked-out', 'recovery-failed', 'confirmation-failed'].includes(type) },
  { id: 'suspicious', label: 'Suspicious', has: ({ type }: NamedEvent) => EVENTS[type][0] === 'alert' },
  { id: 'rights', label: 'Permission changes', has: ({ type }: NamedEvent) => ['role-changed', 'admin-proved', 'altered', 'not-allowed'].includes(type) },
  { id: 'admin', label: 'Administrator actions', has: ({ by, type }: NamedEvent) => by !== null || type === 'admin-proved' }
] as const

/** An action waits here for the administrator's password. */
interface Pending {
  title: string
  detail: string
  yes: string
  run: (password: string) => Promise<WorkReply<SecurityOverview>>
}

function Confirm({ pending, onDone, onCancel }: { pending: Pending; onDone: (overview: SecurityOverview) => void; onCancel: () => void }): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async (): Promise<void> => {
    setBusy(true)
    setNotice('')
    const reply = await pending.run(password).catch(() => ({ ok: false as const, message: 'That didn’t work. Nothing was changed.' }))
    setPassword('')
    setBusy(false)
    if (reply.ok) onDone(reply.value)
    else setNotice(reply.message)
  }
  return (
    <form
      aria-label={pending.title}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      onKeyDown={(event) => event.key === 'Escape' && onCancel()}
      className="mb-6 animate-enter space-y-3 rounded-xl border border-amber/60 bg-hull p-4"
    >
      <h3 className="font-medium">{pending.title}</h3>
      <p className="text-mute">{pending.detail}</p>
      <PasswordField key={pending.title} autoFocus label="Your password" value={password} onChange={setPassword} />
      {notice && <p role="alert" className="text-amber">{notice}</p>}
      <div className="flex gap-2">
        <Button primary type="submit" disabled={password === '' || busy}>
          {pending.yes}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

const QUIET = 'shrink-0 rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink'

interface RowProps {
  account: AccountInfo
  isMe: boolean
  onAsk: (pending: Pending) => void
  onAllow: (id: string) => void
}

function AccountRow({ account: { id, email, role, createdAt, lastSignIn, confirmed, pausedUntil, altered }, isMe, onAsk, onAllow }: RowProps): React.JSX.Element {
  const name = email || 'Unknown until they sign in'
  const next = role === 'admin' ? 'user' : 'admin'
  return (
    <li className="flex flex-wrap items-center gap-x-1 py-2">
      <span className="min-w-52 flex-1">
        <span className="break-all">{name}</span> <span className={role === 'admin' ? 'text-cyan' : 'text-mute'}>{ROLE_NAMES[role]}</span>
        <span className="block text-sm text-mute">
          {isMe ? 'Signed in now' : lastSignIn ? `Last here ${when.format(lastSignIn)}` : 'Never signed in'}, since {new Date(createdAt).toLocaleDateString()}, email {confirmed ? 'confirmed' : 'not confirmed'}
        </span>
        {pausedUntil && <span className="block text-sm text-amber">Too many wrong passwords. Paused until {time.format(pausedUntil)}.</span>}
        {altered && <span className="block text-sm text-amber">This account’s file was changed outside JAY, so it has no special rights.</span>}
      </span>
      {pausedUntil && (
        <button type="button" onClick={() => onAllow(id)} className={QUIET}>
          Allow again
        </button>
      )}
      {!isMe && (
        <>
          <button
            type="button"
            aria-label={`${next === 'admin' ? 'Make administrator' : 'Make user'}: ${name}`}
            onClick={() =>
              onAsk({
                title: next === 'admin' ? `Make ${name} an administrator?` : `Make ${name} an ordinary user?`,
                detail: next === 'admin' ? 'They can then see this page, change roles, including yours, and delete accounts. They still can’t read anyone’s work.' : 'They keep their account and their work, and lose this page.',
                yes: next === 'admin' ? 'Make administrator' : 'Make user',
                run: (password) => window.jay.security.setRole({ id, role: next, password })
              })
            }
            className={QUIET}
          >
            {next === 'admin' ? 'Make administrator' : 'Make user'}
          </button>
          <button
            type="button"
            aria-label={`Delete ${name}`}
            onClick={() => onAsk({ title: `Delete ${name}?`, detail: 'Everything in this account goes for good. After your password, your system asks once more.', yes: 'Go on', run: (password) => window.jay.security.removeAccount({ id, password }) })}
            className={QUIET}
          >
            Delete
          </button>
        </>
      )}
    </li>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section aria-label={title} className="mb-10">
      <h3 className="mb-3 font-wide text-lg font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** For administrators. The main process refuses everyone else, whatever the window shows. */
export function SecurityView(): React.JSX.Element {
  const me = useAuth((store) => store.state?.me?.id)
  const [overview, setOverview] = useState<SecurityOverview | null>(null)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('all')

  const take = useCallback((reply: WorkReply<SecurityOverview>): void => {
    if (reply.ok) setOverview(reply.value)
    setNotice(reply.ok ? '' : reply.message)
  }, [])
  const load = useCallback(async (): Promise<void> => take(await window.jay.security.overview()), [take])
  useEffect(() => void load(), [load])
  usePolling(load, REFRESH_MS)

  if (!overview) return <p role={notice ? 'alert' : undefined} className={notice ? 'text-amber' : 'text-mute'}>{notice || 'Checking…'}</p>
  const { accounts, session, events, seenUntil, checks, policy } = overview
  const alerts = events.filter(({ type, at }) => EVENTS[type][0] === 'alert' && at > seenUntil)
  const failed = events.filter((event) => event.at > Date.now() - DAY_MS && event.type !== 'locked-out' && VIEWS[2].has(event)).length
  const shown = events.filter(VIEWS.find(({ id }) => id === view)?.has ?? (() => true)).slice(0, 200)
  const setPolicy = (change: Partial<Policy>): void =>
    setPending({
      title: 'Change the security settings?',
      detail: change.registration === undefined ? `JAY will sign out after ${idleText(change.idleMinutes ?? 0)} without anyone at the computer.` : change.registration ? 'Anyone at this computer can then create an account of their own.' : 'Nobody can create an account any more, until you allow it again.',
      yes: 'Change',
      run: (password) => window.jay.security.setPolicy({ policy: { ...policy, ...change }, password })
    })

  return (
    <Page
      title="Security"
      description={`${alerts.length === 0 ? 'No new alerts' : `${alerts.length} new ${alerts.length === 1 ? 'alert' : 'alerts'}`}, ${failed} failed ${failed === 1 ? 'attempt' : 'attempts'} in the last 24 hours, ${checks.filter(({ ok }) => ok).length} of ${checks.length} checks passed.`}
    >
      {notice && <p role="alert" className="mb-4 text-amber">{notice}</p>}
      {pending && (
        <Confirm
          pending={pending}
          onCancel={() => setPending(null)}
          onDone={(next) => {
            setOverview(next)
            setPending(null)
          }}
        />
      )}

      {alerts.length > 0 && (
        <Section title="Alerts">
          <EventList label="Alerts" events={alerts} empty="" />
          <Button className="mt-3" onClick={() => void window.jay.security.see().then(take)}>
            Mark as read
          </Button>
        </Section>
      )}

      <Section title="Session">
        <p>
          {session.email} has been signed in since {time.format(session.since)}. JAY signs out after {idleText(session.idleMinutes)} without anyone at the computer, and at {when.format(session.until)} at the latest.
        </p>
        <p className="mt-1 text-sm text-mute">Only one person can be signed in at a time, and closing JAY signs them out.</p>
      </Section>

      <Section title="Protection">
        <ul aria-label="Checks" className="divide-y divide-line border-y border-line">
          {checks.map(({ id, label, ok, detail }) => (
            <li key={id} className="flex items-baseline gap-3 py-2">
              <span className={`w-12 shrink-0 text-sm font-medium ${ok ? 'text-cyan' : 'text-amber'}`}>{ok ? 'OK' : 'Check'}</span>
              <span className="min-w-0 flex-1">
                {label}
                <span className="block text-sm text-mute">{detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Accounts">
        <ul aria-label="Accounts" className="mb-5 divide-y divide-line border-y border-line">
          {accounts.map((account) => (
            <AccountRow key={account.id} account={account} isMe={account.id === me} onAsk={setPending} onAllow={(id) => void window.jay.security.allowAgain(id).then(take)} />
          ))}
        </ul>
        <div className="space-y-4">
          <Switch label="Others may create an account" hint="Each account has its own work, encrypted with its own password. You can’t read it, and they can’t read yours." checked={policy.registration} onChange={(registration) => setPolicy({ registration })} />
          <label className="flex items-center gap-3">
            Sign out when nobody is there for
            <select value={policy.idleMinutes} onChange={(event) => setPolicy({ idleMinutes: Number(event.target.value) })} className="field w-auto!">
              {IDLE_CHOICES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {idleText(minutes)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Section>

      <Section title="Activity">
        <div role="group" aria-label="Show" className="mb-3 flex flex-wrap gap-1">
          {VIEWS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} className="rounded-lg px-3 py-1.5 text-sm text-mute transition hover:text-ink aria-pressed:bg-raised aria-pressed:text-cyan">
              {label}
            </button>
          ))}
        </div>
        <EventList label="Activity" events={shown} empty="Nothing of this kind has happened." />
      </Section>
    </Page>
  )
}
