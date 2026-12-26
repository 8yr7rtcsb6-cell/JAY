import { IconButton } from '@/components/IconButton'
import { useAssets } from '@/stores/assets'

/** What an import is doing, and what went wrong with the last one. */
export function ImportStatus({ className = '' }: { className?: string }): React.JSX.Element | null {
  const progress = useAssets((state) => state.progress)
  const problems = useAssets((state) => state.problems)
  const dismiss = useAssets((state) => state.dismissProblems)
  if (progress) {
    return (
      <p role="status" className={`glass w-fit animate-enter px-4 py-2.5 ${className}`}>
        {progress}
      </p>
    )
  }
  if (problems.length === 0) return null
  return (
    <div role="alert" className={`glass flex max-w-lg animate-enter items-start gap-2 py-2 pr-2 pl-4 ${className}`}>
      <ul className="max-h-40 flex-1 space-y-1.5 overflow-y-auto py-1.5">
        {problems.map(({ file, message }, index) => (
          <li key={index}>
            <span className="font-medium break-all">{file}</span>
            <span className="block text-sm text-amber">{message}</span>
          </li>
        ))}
      </ul>
      <IconButton icon="close" label="Close" onClick={dismiss} />
    </div>
  )
}
