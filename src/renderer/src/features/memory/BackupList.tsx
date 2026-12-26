import { useState } from 'react'
import { type Backup, type BackupKind, type LibraryOverview } from '@shared/library'
import { Button, ConfirmButton } from '@/components/Button'
import { formatBytes } from '@/features/assets/size'
import { PasswordField } from '@/features/security/PasswordField'
import { flushPersist } from '@/lib/persist'
import { tell, type Notice } from './tell'

const KINDS: Record<BackupKind, string> = {
  auto: 'Automatic',
  manual: 'Made by you',
  before: 'From before you went back',
  damaged: 'Damaged library, set aside',
  old: 'Files from before JAY used SQLite'
}
const when = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface Props {
  overview: LibraryOverview
  onChange: () => void
}

export function BackupList({ overview: { backups }, onChange }: Props): React.JSX.Element {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (what: string, start: () => ReturnType<typeof tell>): Promise<void> => {
    setBusy(what)
    setNotice(null)
    await flushPersist()
    setNotice(await start().finally(() => setBusy(null)))
    onChange()
  }
  const [locked, setLocked] = useState(false)
  const [secret, setSecret] = useState('')
  const { library } = window.jay
  const open = (key?: string): Promise<void> =>
    run('Opening the backup', async () => {
      const reply = await library.openBackup(key)
      setLocked(reply.ok ? reply.value === 'locked' : key !== undefined)
      if (!reply.ok) return { text: reply.message, good: false }
      return reply.value === 'done' ? { text: 'Done.', good: true } : null
    })
  return (
    <>
      <p className="mb-4 max-w-prose text-mute">
        JAY makes a backup every hour while you work, and keeps the last one of seven days and of four weeks. Those are on the same disk and don’t hold 3D model files. For another disk or computer, save a full backup. All of them are encrypted, and a full backup opens with the password or recovery code you have when you make it.
      </p>
      <div className="mb-5 flex flex-wrap gap-2">
        <Button disabled={busy !== null} onClick={() => void run('Making a backup', () => tell(library.backUp(), 'Backed up.'))}>
          Back up now
        </Button>
        <Button primary disabled={busy !== null} onClick={() => void run('Saving a full backup', () => tell(library.saveBackup(), 'Saved, and checked that it can be read.'))}>
          Save a full backup
        </Button>
        <Button disabled={busy !== null} onClick={() => void open()}>
          Open a backup file
        </Button>
      </div>
      {locked && (
        <form
          aria-label="Unlock the backup"
          onSubmit={(event) => {
            event.preventDefault()
            void open(secret).then(() => setSecret(''))
          }}
          className="mb-5 max-w-md space-y-3 rounded-xl border border-line bg-hull p-4"
        >
          <p>This backup is from another account, or from before you changed computers. Enter the password or recovery code that account had when the backup was made.</p>
          <PasswordField autoFocus label="Password or recovery code" value={secret} onChange={setSecret} />
          <div className="flex gap-2">
            <Button primary type="submit" disabled={secret === '' || busy !== null}>
              Open it
            </Button>
            <Button onClick={() => setLocked(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {busy && <p className="mb-4 animate-pulse text-mute">{busy}…</p>}
      {notice && (
        <p role="status" className={`mb-4 ${notice.good ? 'text-cyan' : 'text-amber'}`}>
          {notice.text}
        </p>
      )}
      {backups.length === 0 ? (
        <p className="text-mute">No backups yet. The first one comes a few seconds after JAY starts.</p>
      ) : (
        <ul aria-label="Backups" className="divide-y divide-line border-y border-line">
          {backups.map(({ name, kind, at, bytes }: Backup) => (
            <li key={name} className="flex items-center gap-1 py-1.5">
              <span className="min-w-0 flex-1">
                {when(at)}{' '}
                <span className="text-sm text-mute">
                  {KINDS[kind]}, {formatBytes(bytes)}
                </span>
              </span>
              {kind !== 'damaged' && kind !== 'old' && (
                <ConfirmButton label="Go back to this" target={when(at)} onConfirm={() => void run('Going back', () => tell(library.goBackTo(name), 'Done.'))} />
              )}
              <ConfirmButton label="Delete" target={`backup from ${when(at)}`} onConfirm={() => void run('Deleting', () => tell(library.removeBackup(name), 'Deleted.'))} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 max-w-prose text-sm text-mute">Going back replaces your memories, conversations and projects with those from the backup. JAY backs up the way they are now first, so you can return.</p>
    </>
  )
}
