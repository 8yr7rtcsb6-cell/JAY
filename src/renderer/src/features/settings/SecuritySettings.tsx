import { useEffect, useState } from 'react'
import { PASSWORD, passwordProblem, ROLE_NAMES, type NamedEvent } from '@shared/security'
import { Button } from '@/components/Button'
import { EventList } from '@/features/security/EventList'
import { PasswordField } from '@/features/security/PasswordField'
import { RecoveryCode } from '@/features/security/RecoveryCode'
import { flushPersist } from '@/lib/persist'
import { useAuth } from '@/stores/auth'
import { Group } from './fields'

type Done = { text: string; good: boolean } | null
const Said = ({ done }: { done: Done }): React.JSX.Element | null => done && <p role={done.good ? 'status' : 'alert'} className={done.good ? 'text-cyan' : 'text-amber'}>{done.text}</p>
const FAILED = { ok: false as const, message: 'That didn’t work. Nothing was changed.' }

function ChangePassword({ email }: { email: string }): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [done, setDone] = useState<Done>(null)
  const [busy, setBusy] = useState(false)
  const problem = passwordProblem(next, email)
  const send = async (): Promise<void> => {
    setBusy(true)
    const reply = await window.jay.auth.changePassword({ password, next }).catch(() => FAILED)
    setBusy(false)
    setPassword('')
    if (reply.ok) {
      setNext('')
      setAgain('')
    }
    setDone(reply.ok ? { text: `Your password is changed. The recovery code stays the same. ${reply.value.notice}`.trim(), good: true } : { text: reply.message, good: false })
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      className="space-y-3"
    >
      <PasswordField label="Password now" value={password} onChange={setPassword} />
      <PasswordField label="New password" value={next} onChange={setNext} hint={(next !== '' && problem) || `At least ${PASSWORD.min} characters. A few unrelated words work well.`} />
      <PasswordField label="New password again" value={again} onChange={setAgain} hint={again !== '' && again !== next ? 'The two aren’t the same yet.' : undefined} />
      <Said done={done} />
      <Button primary type="submit" disabled={busy || password === '' || problem !== null || next !== again}>
        Change password
      </Button>
    </form>
  )
}

function NewCode(): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [done, setDone] = useState<Done>(null)
  if (code) return <RecoveryCode code={code} onDone={() => setCode('')} />
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void window.jay.auth
          .renewCode(password)
          .catch(() => FAILED)
          .then((reply) => {
            setPassword('')
            if (reply.ok) setCode(reply.value.code)
            setDone(reply.ok ? null : { text: reply.message, good: false })
          })
      }}
      className="space-y-3"
    >
      <PasswordField label="Password" value={password} onChange={setPassword} />
      <Said done={done} />
      <Button type="submit" disabled={password === ''}>
        Make a new code
      </Button>
    </form>
  )
}

function DeleteAccount(): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [done, setDone] = useState<Done>(null)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void flushPersist()
          .then(() => window.jay.auth.deleteAccount(password))
          .catch(() => FAILED)
          .then((reply) => {
            setPassword('')
            if (!reply.ok) setDone({ text: reply.message, good: false })
          })
      }}
      className="space-y-3"
    >
      <PasswordField label="Password" value={password} onChange={setPassword} />
      <Said done={done} />
      <Button type="submit" disabled={password === ''}>
        Delete my account
      </Button>
    </form>
  )
}

/** Only for an administrator whose computer lost its own key. */
function Prove(): React.JSX.Element {
  const { prove, notice, busy } = useAuth()
  const [code, setCode] = useState('')
  return (
    <Group title="Confirm that you’re the administrator" about="This computer lost JAY’s own key, or the account file was changed, so your role can’t be checked. Your work is safe. Enter your recovery code once.">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void prove(code).then(() => setCode(''))
        }}
        className="space-y-3"
      >
        <label className="block">
          Recovery code
          <input value={code} autoComplete="off" spellCheck={false} maxLength={100} onChange={(event) => setCode(event.target.value)} className="field mt-1.5 font-mono" />
        </label>
        {notice && <p role="alert" className="text-amber">{notice}</p>}
        <Button primary type="submit" disabled={code === '' || busy}>
          Confirm
        </Button>
      </form>
    </Group>
  )
}

/** The account on this computer. The online one is under Plans. */
export function SecuritySettings(): React.JSX.Element | null {
  const me = useAuth((store) => store.state?.me)
  const signOut = useAuth((store) => store.signOut)
  const [events, setEvents] = useState<NamedEvent[]>([])
  useEffect(() => {
    void window.jay.auth.activity().then((reply) => setEvents(reply.ok ? reply.value : []))
  }, [])
  if (!me) return null
  return (
    <>
      {me.mustProve && <Prove />}
      <Group>
        <p>
          {me.email} <span className="text-mute">{ROLE_NAMES[me.role]}</span>
        </p>
        <p className="text-sm text-mute">
          {me.confirmed ? 'Your email is confirmed.' : 'Your email isn’t confirmed. That happens when you sign in to the online account with the same address.'} Your work is encrypted on this computer, and only your password or recovery code opens it.
        </p>
        <Button onClick={() => void signOut()}>Sign out</Button>
      </Group>
      <Group title="Password">
        <ChangePassword email={me.email} />
      </Group>
      <Group title="Recovery code" about="Make a new one if you lost yours or someone may have seen it. The old one stops working. It opens your work on this computer. Your online account keeps its own code.">
        <NewCode />
      </Group>
      <Group title="Activity" about="What happened in your account. If you don’t recognise something, change your password.">
        <EventList own label="Your activity" events={events.slice(0, 100)} empty="Nothing yet." />
      </Group>
      <Group title="Delete account" about="Deletes everything you have in JAY on this computer, for good. Your online account and its cloud copy stay. You delete those on JAY’s web page, or the copy alone under Cloud copy.">
        <DeleteAccount />
      </Group>
    </>
  )
}
