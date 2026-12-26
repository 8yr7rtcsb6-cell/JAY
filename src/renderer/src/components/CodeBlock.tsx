import { useEffect, useRef, useState } from 'react'

/** A scrollable code block with a copy button. Used for fenced code in replies. */
export function CodeBlock({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const preRef = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(preRef.current?.textContent?.trimEnd() ?? '')
    setCopied(true)
  }

  return (
    <div className="relative rounded-lg border border-line bg-hull">
      <button
        type="button"
        onClick={() => void copy()}
        className="absolute top-1.5 right-1.5 rounded-md bg-raised px-2.5 py-1 text-sm text-mute transition-colors hover:text-ink"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <pre ref={preRef} className="overflow-x-auto p-4 pr-20 text-[0.95rem]">
        {children}
      </pre>
    </div>
  )
}
