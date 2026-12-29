import { useEffect, useState } from 'react'
import { LOGIN_IDS, LOGINS } from '@shared/account'
import { PASSWORD, passwordProblem } from '@shared/security'
import { Button } from '@/components/Button'
import { useAccount } from '@/stores/account'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'
import { PasswordField } from '../security/PasswordField'
import { RecoveryCode } from '../security/RecoveryCode'
import { Devices } from './Devices'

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
        <PasswordField label="Password" value={password} onChange={setPassword} hint={`At least ${PASSWORD.min} characters. The server keeps only a hash of it.`} />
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
function NewOnlinePassword({ isDue, email }: { isDue: boolean; email: string }): React.JSX.Element {
  const { busy, setPassword } = useAccount()
  const [open, setOpen] = useState(false)
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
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
  const problem = passwordProblem(next, email)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void setPassword({ password: old, next }).then((ok) => {
          setOld('')
          if (!ok) return
          setNext('')
          setOpen(false)
          setDone(true)
        })
      }}
      className="space-y-3"
    >
      {!isDue && <PasswordField label="Online password now" value={old} onChange={setOld} />}
      <PasswordField label="New online password" value={next} onChange={setNext} hint={(next !== '' && problem) || `At least ${PASSWORD.min} characters. Your other devices are signed out.`} />
      <Button primary type="submit" disabled={busy !== null || problem !== null || (!isDue && old === '')}>
        Save
      </Button>
    </form>
  )
}

/** Who is signed in, or the way in. */
export function AccountPanel(): React.JSX.Element | null {
  const { state, busy, load, signOut, signOutEverywhere, confirm, cancel, forgetCode } = useAccount()
  useEffect(() => void load(), [load])
  if (!state) return null
  if (state.recovery) {
    return (
      <>
        <h4 className="mb-3 font-medium">Save the recovery code of your online account</h4>
        <RecoveryCode code={state.recovery} scope="online" onDone={forgetCode} />
      </>
    )
  }
  return (
    <div className="space-y-4">
      {state.email === null ? (
        <>
          <p>An online account opens JAY on your other computers too, and is for the larger plans and the cloud copy. Everything in Community works without one. Here it has a password of its own, separate from the one you open JAY with on this computer.</p>
          <SignIn />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              Signed in online{state.email && <> as <span className="select-text">{state.email}</span></>}.
            </p>
            <Button disabled={busy !== null} onClick={() => void signOut()}>
              Sign out online
            </Button>
          </div>
          {busy === 'confirm' ? (
            <div role="status" className="space-y-3">
              <p>A link is on its way to {state.email}. Open it on this computer.</p>
              <Button onClick={cancel}>Cancel</Button>
            </div>
          ) : (
            !state.confirmed && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-mute">Nobody has checked yet that this email is yours. Confirm it, so that a link can help if you ever forget your password.</p>
                <Button disabled={busy !== null} onClick={() => void confirm()}>
                  Confirm by email
                </Button>
              </div>
            )
          )}
          {state.linked && !state.mustSetPassword ? (
            <p className="text-sm text-mute">
              One password opens this account and your work here. You change it under{' '}
              <button type="button" onClick={() => useUi.getState().openSettings('security')} className="text-cyan underline underline-offset-3">
                Security
              </button>
              .
            </p>
          ) : (
            <NewOnlinePassword isDue={state.mustSetPassword} email={state.email} />
          )}
          <details>
            <summary className="cursor-pointer text-sm text-cyan">Where you’re signed in</summary>
            <div className="mt-3 space-y-3">
              <Devices load={window.jay.account.sessions} end={window.jay.account.endSession} />
              <Button disabled={busy !== null} onClick={() => void signOutEverywhere()}>
                Sign out on all devices
              </Button>
            </div>
          </details>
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
