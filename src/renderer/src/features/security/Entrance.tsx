import { useEffect, useState } from 'react'
import { cleanEmail, isEmail, passwordProblem, type AuthState } from '@shared/security'
import { App } from '@/app/App'
import { Button } from '@/components/Button'
import { WindowButtons } from '@/components/TitleBar'
import { flushPersist } from '@/lib/persist'
import { useAuth } from '@/stores/auth'
import { PasswordField } from './PasswordField'
import { RecoveryCode } from './RecoveryCode'

type Way = 'sign-in' | 'register' | 'recover'

function Form({ state }: { state: AuthState }): React.JSX.Element {
  const { busy, notice, register, signIn, recover, clear } = useAuth()
  const [way, setWay] = useState<Way>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [code, setCode] = useState('')
  const now = state.first ? 'register' : way
  const isNew = now !== 'sign-in'
  const problem = isNew ? passwordProblem(password, email) : null
  const ready = isEmail(cleanEmail(email)) && password !== '' && (!isNew || (!problem && password === again)) && (now !== 'recover' || code.trim() !== '')
  const change = (next: Way): void => {
    setWay(next)
    setPassword('')
    setAgain('')
    setCode('')
    clear()
  }
  const send = async (): Promise<void> => {
    if (!ready || busy) return
    if (now === 'register') await register(email, password)
    else if (now === 'recover') await recover(email, code, password)
    else await signIn(email, password)
    // Right or wrong, it has no business staying in the window.
    setPassword('')
    setAgain('')
  }
  const title = { 'sign-in': 'Sign in', register: state.first ? 'Create the first account' : 'Create an account', recover: 'Use your recovery code' }[now]
  const other = (to: Way, label: string): React.JSX.Element => (
    <button type="button" onClick={() => change(to)} className="text-cyan underline-offset-3 hover:underline">
      {label}
    </button>
  )
  return (
    <form
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      className="space-y-4"
    >
      <h2 className="font-wide text-2xl font-semibold">{title}</h2>
      {state.first && (
        <p className="text-mute">
          It stays on this computer, needs no internet, and makes you JAY’s administrator here. Your password locks everything you do in JAY.
          {state.hasOldWork && ' The work you already have moves into this account and is encrypted.'}
        </p>
      )}
      {now === 'recover' && <p className="text-mute">You get a new password and a new code. The old ones stop working.</p>}
      <label className="block">
        Email
        <input type="email" autoFocus autoComplete="off" spellCheck={false} value={email} maxLength={254} onChange={(event) => setEmail(event.target.value)} className="field mt-1.5" />
      </label>
      {now === 'recover' && (
        <label className="block">
          Recovery code
          <input value={code} autoComplete="off" spellCheck={false} maxLength={100} onChange={(event) => setCode(event.target.value)} className="field mt-1.5 font-mono" />
        </label>
      )}
      <PasswordField label={now === 'recover' ? 'New password' : 'Password'} value={password} onChange={setPassword} hint={isNew ? ((password !== '' && problem) || 'At least 12 characters. A few unrelated words work well.') : undefined} />
      {isNew && <PasswordField label="The same password again" value={again} onChange={setAgain} hint={again !== '' && again !== password ? 'The two aren’t the same yet.' : undefined} />}
      {notice && (
        <p role="alert" className="text-amber">
          {notice}
        </p>
      )}
      <Button primary type="submit" disabled={!ready || busy} className="w-full">
        {busy ? 'One moment…' : title}
      </Button>
      {!state.first && (
        <p className="flex flex-wrap justify-between gap-x-5 gap-y-2 text-sm">
          {now !== 'sign-in' && other('sign-in', 'Back to sign in')}
          {now === 'sign-in' && other('recover', 'Forgot your password?')}
          {now === 'sign-in' && state.mayRegister && other('register', 'Create an account')}
        </p>
      )}
    </form>
  )
}

/** Nothing of JAY is loaded before somebody is signed in, and the main process wouldn't answer either. */
export function Entrance(): React.JSX.Element | null {
  const { state, code, load, forgetCode } = useAuth()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    load().then(
      // Whoever sees the sign-in or JAY itself has a version that works.
      () => window.jay.ultron.ready(),
      () => setFailed(true)
    )
    return window.jay.auth.onEnding(() => {
      void flushPersist().finally(() => window.jay.auth.flushed())
    })
  }, [load])

  if (state?.me && !code) return <App />
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <header className="drag flex h-12 items-center justify-end pr-2">
        <WindowButtons />
      </header>
      <main className="grid place-items-center overflow-y-auto p-8">
        {failed ? (
          <p role="alert" className="text-amber">JAY couldn’t read its accounts, so it stopped. Restart to try again.</p>
        ) : (
          state && (
            <div className="w-full max-w-md animate-enter">
              <h1 className="mb-8 font-wide text-5xl font-bold text-cyan">JAY</h1>
              {code ? (
                <>
                  <h2 className="mb-4 font-wide text-2xl font-semibold">Save your recovery code</h2>
                  <RecoveryCode code={code} onDone={forgetCode} />
                </>
              ) : (
                <Form state={state} />
              )}
            </div>
          )
        )}
      </main>
    </div>
  )
}
