import { useState } from 'react'
import { type Backup, type BackupKind, type LibraryOverview } from '@shared/library'
import { Button, ConfirmButton } from '@/components/Button'
import { formatBytes } from '@/features/assets/size'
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
  const { library } = window.jay
  return (
    <>
      <p className="mb-4 max-w-prose text-mute">
        JAY makes a backup every day and keeps seven days and four weeks. Those are on the same disk and don’t hold 3D model files. For another disk or computer, save a full backup.
      </p>
      <div className="mb-5 flex flex-wrap gap-2">
        <Button disabled={busy !== null} onClick={() => void run('Making a backup', () => tell(library.backUp(), 'Backed up.'))}>
          Back up now
        </Button>
        <Button primary disabled={busy !== null} onClick={() => void run('Saving a full backup', () => tell(library.saveBackup(), 'Saved, and checked that it can be read.'))}>
          Save a full backup
        </Button>
        <Button disabled={busy !== null} onClick={() => void run('Opening the backup', () => tell(library.openBackup(), 'Done.'))}>
          Open a backup file
        </Button>
      </div>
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
