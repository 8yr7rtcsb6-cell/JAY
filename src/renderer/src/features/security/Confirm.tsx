import { useState } from 'react'
import type { WorkReply } from '@shared/engineering'
import { Button } from '@/components/Button'
import { PasswordField } from './PasswordField'

/** An action waits here for the administrator's password. */
export interface Pending<T> {
  title: string
  detail: string
  yes: string
  run: (password: string) => Promise<WorkReply<T>>
}

interface Props<T> {
  pending: Pending<T>
  label?: string
  onDone: (value: T) => void
  onCancel: () => void
  /** What else the action needs to know. */
  children?: React.ReactNode
}

export function Confirm<T>({ pending, label = 'Your password', onDone, onCancel, children }: Props<T>): React.JSX.Element {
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
      {children}
      <PasswordField key={pending.title} autoFocus={!children} label={label} value={password} onChange={setPassword} />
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
