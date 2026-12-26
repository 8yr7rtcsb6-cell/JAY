import { useEffect, useState } from 'react'
import { LOGIN_IDS, LOGINS } from '@shared/account'
import { PASSWORD_LENGTH } from '@shared/cloudCopy'
import { Button } from '@/components/Button'
import { useAccount } from '@/stores/account'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'

export function AccountNotice(): React.JSX.Element | null {
  const notice = useAccount((state) => state.notice)
  return notice ? <p role="alert" className="text-amber select-text">{notice}</p> : null
}

/** Google, Apple or an email address. */
export function SignIn(): React.JSX.Element {
  const { busy, logins, signIn, signInWith, forgot, cancel, loadLogins } = useAccount()
  const localOnly = useSystem((state) => state.settings.localOnly)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  useEffect(() => {
    if (!localOnly) void loadLogins()
  }, [localOnly, loadLogins])
  if (localOnly) return <p>Local-only mode is on, so JAY can’t reach an account. You can switch it off in Settings under Privacy.</p>

  const waiting = LOGIN_IDS.find((id) => id === busy)
  if (waiting) {
    return (
      <div role="status" className="space-y-3">
        <p>Sign in with {LOGINS[waiting]} in your browser. JAY goes on when you’re done.</p>
        <Button onClick={cancel}>Cancel</Button>
      </div>
    )
  }
  if (busy === 'forgot') {
    return (
      <div role="status" className="space-y-3">
        <p>If there is an online account with this email, a link is on its way to it. Open it on this computer, then JAY asks for a new password.</p>
        <Button onClick={cancel}>Cancel</Button>
      </div>
    )
  }
  const send = async (create: boolean): Promise<void> => {
    if (await signIn({ email, password, create })) setPassword('')
  }
  const filled = email.trim() !== '' && password !== ''
  const missing = LOGIN_IDS.filter((id) => logins && !logins.includes(id))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {LOGIN_IDS.map((id) => (
          <Button key={id} disabled={busy !== null || !logins?.includes(id)} onClick={() => void signInWith(id)}>
            Continue with {LOGINS[id]}
          </Button>
        ))}
      </div>
      {missing.length > 0 && <p className="text-sm text-mute">{missing.map((id) => LOGINS[id]).join(' and ')} sign-in isn’t switched on for JAY yet.</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void send(false)
        }}
        className="space-y-4 border-t border-line pt-4"
      >
        <label className="block">
          Email
          <input type="email" autoComplete="off" value={email} maxLength={254} onChange={(event) => setEmail(event.target.value)} className="field mt-1.5 select-text" />
        </label>
        <label className="block">
          Password
          <input type="password" autoComplete="off" value={password} maxLength={PASSWORD_LENGTH.max} onChange={(event) => setPassword(event.target.value)} className="field mt-1.5" />
          <span className="mt-1.5 block text-sm text-mute">At least {PASSWORD_LENGTH.min} characters, for JAY only. JAY doesn’t store it.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button primary type="submit" disabled={!filled || busy !== null}>
            {busy === 'email' ? 'One moment' : 'Sign in'}
          </Button>
          <Button disabled={!filled || busy !== null} onClick={() => void send(true)}>
            Create account
          </Button>
          <Button disabled={email.trim() === '' || busy !== null} onClick={() => void forgot(email)}>
            Forgot password
          </Button>
        </div>
      </form>
    </div>
  )
}

/** Also for whoever forgot the old one and came in through the email. */
function NewOnlinePassword({ isDue }: { isDue: boolean }): React.JSX.Element {
  const { busy, setPassword } = useAccount()
  const [open, setOpen] = useState(false)
  const [password, setDraft] = useState('')
  const [done, setDone] = useState(false)
  if (!open && !isDue) {
    return (
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => { setOpen(true); setDone(false) }} className="text-sm text-cyan underline underline-offset-3">
          Change the online password
        </button>
        {done && <span role="status" className="text-sm text-mute">Changed.</span>}
      </div>
    )
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void setPassword(password).then((ok) => {
          if (!ok) return
          setDraft('')
          setOpen(false)
          setDone(true)
        })
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <label className="min-w-52 flex-1">
        New online password
        <input type="password" autoComplete="off" value={password} minLength={PASSWORD_LENGTH.min} maxLength={PASSWORD_LENGTH.max} onChange={(event) => setDraft(event.target.value)} className="field mt-1.5" />
      </label>
      <Button primary type="submit" disabled={busy !== null || password.length < PASSWORD_LENGTH.min}>
        Save
      </Button>
    </form>
  )
}

/** Who is signed in, or the way in. */
export function AccountPanel(): React.JSX.Element | null {
  const { state, busy, load, signOut, signOutEverywhere } = useAccount()
  useEffect(() => void load(), [load])
  if (!state) return null
  return (
    <div className="space-y-4">
      {state.email === null ? (
        <>
          <p>An online account is for JAY Professional and for the cloud copy. Everything in Community works without one. It is separate from the account you open JAY with, and has its own password.</p>
          <SignIn />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              Signed in online{state.email && <> as <span className="select-text">{state.email}</span></>}.
            </p>
            <Button disabled={busy !== null} onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
          <NewOnlinePassword isDue={state.mustSetPassword} />
          <button type="button" disabled={busy !== null} onClick={() => void signOutEverywhere()} className="text-sm text-cyan underline underline-offset-3">
            Sign out on all computers
          </button>
          <p className="mt-1! text-sm text-mute">Another computer that is syncing right now can go on for up to an hour.</p>
          <p className="text-sm text-mute">
            Your work stays on this computer. To have it on your others too, switch on the{' '}
            <button type="button" onClick={() => useUi.getState().openSettings('copy')} className="text-cyan underline underline-offset-3">
              cloud copy
            </button>
            .
          </p>
        </>
      )}
      <AccountNotice />
    </div>
  )
}
