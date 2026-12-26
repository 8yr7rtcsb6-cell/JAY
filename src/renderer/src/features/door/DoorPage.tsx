import { useState } from 'react'
import { cleanEmail, isEmail, passwordProblem, type Door } from '@shared/security'
import { Button } from '@/components/Button'
import { PasswordField } from '../security/PasswordField'
import { RecoveryCode } from '../security/RecoveryCode'
import { DoorCore } from './DoorCore'

type Way = 'sign-in' | 'register' | 'forgot' | 'recover'

/** What the page asks for. JAY's window and the web page each answer it their own way. */
export interface DoorWays {
  signIn: (input: { email: string; password: string; remember: boolean }) => Promise<void>
  register: (input: { email: string; password: string; remember: boolean; online: boolean }) => Promise<void>
  recover: (input: { email: string; code: string; password: string; remember: boolean }) => Promise<void>
  /** Sends a link to that address. */
  forgot: (input: { email: string; remember: boolean }) => Promise<void>
  newPassword: (password: string) => Promise<void>
  /** This computer's old password or its recovery code. */
  bring: (old: string) => Promise<void>
  cancel: () => Promise<void>
  clear: () => void
}

interface Props {
  door: Door
  busy: boolean
  notice: string
  ways: DoorWays
  mayRegister: boolean
  /** The web page has no work and no account of its own. */
  isWeb?: boolean
  /** Said on top while nobody has an account on this computer yet. */
  welcome?: string
  /** The link is on its way. */
  isWaiting: boolean
  code: { text: string; scope: 'here' | 'both' | 'online'; onDone: () => void } | null
  /** Other services to sign in with. */
  more?: React.ReactNode
}

const HINT = 'At least 12 characters. A few unrelated words work well.'
const TITLES: Record<Way, string> = { 'sign-in': 'Sign in', register: 'Create an account', forgot: 'Forgot your password?', recover: 'Use your recovery code' }
const BUTTONS: Record<Way, string> = { 'sign-in': 'Sign in', register: 'Create account', forgot: 'Send me a link', recover: 'Set the new password' }

const Notice = ({ text }: { text: string }): React.JSX.Element | null => (text ? <p role="alert" className="text-amber">{text}</p> : null)
function Working({ busy, children }: { busy: boolean; children: string }): React.JSX.Element {
  return busy ? <span role="status">One moment…</span> : <>{children}</>
}
function Link({ onClick, children }: { onClick: () => void; children: string }): React.JSX.Element {
  return (
    <button type="button" onClick={onClick} className="text-cyan underline-offset-3 hover:underline">
      {children}
    </button>
  )
}

/** A password twice, or the old one once. */
function OneQuestion({ door, busy, notice, ways, isWeb }: Pick<Props, 'door' | 'busy' | 'notice' | 'ways' | 'isWeb'>): React.JSX.Element {
  const isNew = door.ask === 'new'
  const [first, setFirst] = useState('')
  const [again, setAgain] = useState('')
  const problem = isNew ? passwordProblem(first, door.email) : null
  const send = async (): Promise<void> => {
    await (isNew ? ways.newPassword(first) : ways.bring(first))
    setFirst('')
    setAgain('')
  }
  const title = isNew ? 'Choose a new password' : 'Your password changed'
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
      <p className="text-mute">
        {isNew
          ? `For ${door.email}.${isWeb ? ' All your devices are signed out of it.' : ''}`
          : 'That is the right password for your online account. Your work on this computer is still locked with the one from before. Enter that old password once, or this computer’s recovery code, and from then on the new one opens both.'}
      </p>
      <PasswordField autoFocus label={isNew ? 'New password' : 'Old password or recovery code'} value={first} onChange={setFirst} autoComplete={isNew ? 'new-password' : 'off'} {...(isNew ? { hint: (first !== '' && problem) || HINT } : {})} />
      {isNew && <PasswordField label="The same password again" value={again} onChange={setAgain} autoComplete="new-password" {...(again !== '' && again !== first ? { hint: 'The two aren’t the same yet.' } : {})} />}
      <Notice text={notice} />
      <div className="flex gap-2">
        <Button primary type="submit" disabled={busy || first === '' || problem !== null || (isNew && first !== again)}>
          <Working busy={busy}>{isNew ? 'Save' : 'Open my work'}</Working>
        </Button>
        <Button onClick={() => void ways.cancel()}>Cancel</Button>
      </div>
    </form>
  )
}

function Form({ door, busy, notice, ways, mayRegister, isWeb = false, welcome, more }: Props): React.JSX.Element {
  const [way, setWay] = useState<Way>('sign-in')
  const [email, setEmail] = useState(door.email)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [code, setCode] = useState('')
  const [remember, setRemember] = useState(door.remember)
  const [online, setOnline] = useState(true)
  const isNew = way === 'register' || way === 'recover'
  const problem = isNew ? passwordProblem(password, email) : null
  const ready = isEmail(cleanEmail(email)) && (way === 'forgot' || password !== '') && (!isNew || (!problem && password === again)) && (way !== 'recover' || code.trim() !== '')
  const change = (next: Way): void => {
    setWay(next)
    setPassword('')
    setAgain('')
    setCode('')
    ways.clear()
  }
  const send = async (): Promise<void> => {
    if (!ready || busy) return
    if (way === 'register') await ways.register({ email, password, remember, online: isWeb || online })
    else if (way === 'recover') await ways.recover({ email, code, password, remember })
    else if (way === 'forgot') await ways.forgot({ email, remember })
    else await ways.signIn({ email, password, remember })
    // Right or wrong, it has no business staying in the window.
    setPassword('')
    setAgain('')
  }
  return (
    <form
      aria-label={TITLES[way]}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      className="space-y-4"
    >
      <h2 className="font-wide text-2xl font-semibold">{TITLES[way]}</h2>
      {way === 'sign-in' && welcome && <p className="text-mute">{welcome}</p>}
      {way === 'forgot' && <p className="text-mute">JAY sends a link to your email. Open it {isWeb ? 'in this browser' : 'on this computer'}, then you choose a new password.</p>}
      {way === 'recover' && <p className="text-mute">You get a new password and a new code. The old ones stop working.</p>}
      <label className="block">
        Email
        <input type="email" autoFocus={email === ''} autoComplete={isWeb ? 'username' : 'off'} autoCapitalize="none" spellCheck={false} value={email} maxLength={254} onChange={(event) => setEmail(event.target.value)} className="field mt-1.5" />
      </label>
      {way === 'recover' && (
        <label className="block">
          Recovery code
          <input value={code} autoComplete="off" spellCheck={false} maxLength={100} onChange={(event) => setCode(event.target.value)} className="field mt-1.5 font-mono" />
        </label>
      )}
      {way !== 'forgot' && (
        <PasswordField
          key={way}
          autoFocus={email !== '' && way === 'sign-in'}
          label={way === 'recover' ? 'New password' : 'Password'}
          value={password}
          onChange={setPassword}
          autoComplete={!isWeb ? 'off' : isNew ? 'new-password' : 'current-password'}
          {...(isNew ? { hint: (password !== '' && problem) || HINT } : {})}
        />
      )}
      {isNew && <PasswordField label="The same password again" value={again} onChange={setAgain} autoComplete={isWeb ? 'new-password' : 'off'} {...(again !== '' && again !== password ? { hint: 'The two aren’t the same yet.' } : {})} />}
      {way === 'register' && !isWeb && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5">Where will you use it?</legend>
          {[
            { is: true, label: 'On all my computers', about: 'JAY’s server keeps your email and a hash of your password. Your work stays here until you switch on the cloud copy.' },
            { is: false, label: 'Only on this computer', about: 'Needs no internet, and nothing leaves this computer.' }
          ].map(({ is, label, about }) => (
            <label key={label} className="flex items-start gap-3">
              <input type="radio" name="where" checked={online === is} onChange={() => setOnline(is)} className="mt-1 size-4 shrink-0 accent-cyan" />
              <span>
                {label}
                <span className="block text-sm text-mute">{about}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <label className="flex items-center gap-2.5">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="size-4 accent-cyan" />
          Remember me
        </label>
        {way === 'sign-in' && <Link onClick={() => change('forgot')}>Forgot password?</Link>}
        {way === 'forgot' && <Link onClick={() => change('recover')}>I have my recovery code</Link>}
      </div>
      <Notice text={notice} />
      <Button primary type="submit" disabled={!ready || busy} className="w-full py-2.5">
        <Working busy={busy}>{BUTTONS[way]}</Working>
      </Button>
      {way === 'sign-in' && more}
      <p className="text-center text-mute">
        {way !== 'sign-in' ? <Link onClick={() => change('sign-in')}>Back to sign in</Link> : mayRegister ? <>New to JAY? <Link onClick={() => change('register')}>Create account</Link></> : 'New accounts are switched off on this computer.'}
      </p>
    </form>
  )
}

/** JAY's first page: the same in the program and in a browser. */
export function DoorPage(props: Props): React.JSX.Element {
  const { door, busy, ways, isWaiting, code, isWeb } = props
  return (
    <main className="min-h-0 overflow-y-auto">
      <div className="mx-auto grid min-h-full max-w-6xl content-center items-center gap-x-16 gap-y-6 px-6 py-8 md:grid-cols-[1.1fr_1fr]">
        <div className="grid animate-enter justify-items-center text-center">
          <div className="w-40 md:w-full md:max-w-md">
            <DoorCore busy={busy} />
          </div>
          <h1 className="font-wide text-5xl font-bold text-cyan md:text-6xl">JAY</h1>
          <p className="mt-2 text-lg text-mute">Imagine. Design. Create.</p>
        </div>
        <div className="mx-auto w-full max-w-md animate-enter rounded-2xl border border-line bg-hull p-6 sm:p-8">
          {code ? (
            <>
              <h2 className="mb-4 font-wide text-2xl font-semibold">Save your recovery code</h2>
              {props.notice && <div className="mb-4"><Notice text={props.notice} /></div>}
              <RecoveryCode code={code.text} scope={code.scope} onDone={code.onDone} />
            </>
          ) : isWaiting ? (
            <div role="status" className="space-y-4">
              <h2 className="font-wide text-2xl font-semibold">Look in your email</h2>
              <p>If there is an account with this email, a link is on its way. Open it {isWeb ? 'in this browser' : 'on this computer'}, and JAY goes on by itself.</p>
              <p className="text-mute">Nothing after a few minutes? Look in the spam folder, or go back and use your recovery code.</p>
              <Button onClick={() => void ways.cancel()}>Back</Button>
            </div>
          ) : door.ask ? (
            <OneQuestion {...props} />
          ) : (
            <Form {...props} />
          )}
        </div>
      </div>
    </main>
  )
}
