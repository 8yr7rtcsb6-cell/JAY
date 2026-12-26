import { useState } from 'react'
import { OWNER_CODE_SQL } from '@shared/admin'
import { Button } from '@/components/Button'
import { adminApi } from '@/lib/adminApi'
import { useAdmin } from '@/stores/admin'
import { useUi } from '@/stores/ui'
import { PasswordField } from '../security/PasswordField'

/** The first setup and the recovery are the same: a code only the Supabase dashboard can make. */
export function OwnerForm({ onDone, onCancel }: { onDone: () => Promise<void>; onCancel: () => void }): React.JSX.Element {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async (): Promise<void> => {
    setBusy(true)
    setNotice('')
    const reply = await adminApi().claim({ code, password }).catch(() => ({ ok: false as const, message: 'That didn’t work. Nothing was changed.' }))
    setPassword('')
    setBusy(false)
    if (!reply.ok) return setNotice(reply.message)
    setCode('')
    await onDone()
  }
  return (
    <form
      aria-label="Become the owner of JAY"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      className="animate-enter space-y-4"
    >
      <p>Only someone who can open JAY’s project in the Supabase dashboard can do this. It makes this online account JAY’s owner. If there is an owner already, they and all administrators lose their rights, so it is also the way back in.</p>
      <div>
        <p>Run this in the dashboard’s SQL editor. It shows a code that works once, for an hour.</p>
        <code className="mt-1.5 block rounded-lg bg-hull px-3 py-2 font-mono text-sm break-all select-text">{OWNER_CODE_SQL}</code>
      </div>
      <label className="block">
        Code
        <input value={code} autoComplete="off" spellCheck={false} maxLength={100} onChange={(event) => setCode(event.target.value)} className="field mt-1.5 font-mono" />
      </label>
      <PasswordField label="The password of your online account" value={password} onChange={setPassword} />
      {notice && <p role="alert" className="text-amber">{notice}</p>}
      <div className="flex gap-2">
        <Button primary type="submit" disabled={busy || code.trim() === '' || password === ''}>
          {busy ? 'One moment…' : 'Become the owner'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

/** In JAY's settings. */
export function OwnerSetup(): React.JSX.Element {
  const role = useAdmin((state) => state.standing?.role ?? null)
  const [open, setOpen] = useState(false)
  if (open) {
    return (
      <OwnerForm
        onCancel={() => setOpen(false)}
        onDone={async () => {
          setOpen(false)
          await useAdmin.getState().load()
        }}
      />
    )
  }
  const start = <Button onClick={() => setOpen(true)}>I run JAY’s Supabase project</Button>
  if (!role) return start
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>{role === 'owner' ? 'This online account owns JAY.' : 'This online account is an administrator of JAY.'}</p>
        <Button onClick={() => useUi.getState().go('admin')}>Open administration</Button>
      </div>
      {role === 'admin' && start}
    </>
  )
}
