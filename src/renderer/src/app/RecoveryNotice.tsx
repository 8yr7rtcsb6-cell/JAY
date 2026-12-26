import type { Recovery } from '@shared/library'
import { IconButton } from '@/components/IconButton'
import { formatWhen } from '@/lib/time'

function describe(recovery: Recovery): string {
  if (recovery.type === 'crash') {
    return recovery.at > 0
      ? `JAY didn’t close properly last time. Your work is as it was saved at ${formatWhen(recovery.at)}.`
      : 'JAY didn’t close properly last time. Your saved work is all here.'
  }
  const { backup, rescued } = recovery
  const newer = rescued === 0 ? '' : ` It also rescued ${rescued} ${rescued === 1 ? 'thing' : 'things'} from the damaged file.`
  return backup === null
    ? `JAY’s library was damaged, and there was no backup yet.${newer} The damaged file is kept, see Memory.`
    : `JAY’s library was damaged, so JAY went back to the backup from ${new Date(backup).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.${newer} The damaged file is kept, see Memory.`
}

/** Says what happened after a crash. It stays until somebody has read it. */
export function RecoveryNotice({ recovery, onClose }: { recovery: Recovery; onClose: () => void }): React.JSX.Element {
  return (
    <div role="status" className="absolute top-1 left-1/2 z-30 flex w-max max-w-[min(46rem,90%)] -translate-x-1/2 animate-enter items-center gap-3 rounded-xl border border-line bg-raised py-1.5 pr-1.5 pl-4 shadow-xl">
      <p className={recovery.type === 'damage' ? 'text-amber' : ''}>{describe(recovery)}</p>
      <IconButton icon="close" label="Close this message" onClick={onClose} />
    </div>
  )
}
