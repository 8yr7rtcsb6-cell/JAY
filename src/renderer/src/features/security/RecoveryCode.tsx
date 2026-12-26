import { useState } from 'react'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'

/** Shown once. Whoever loses this and the password loses the work, and that has to be said plainly. */
export function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }): React.JSX.Element {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-4">
      <p>If you ever forget your password, this code is the only way back in. Write it down or put it in a password manager. JAY doesn’t keep it and can’t show it again.</p>
      <p aria-label="Recovery code" className="grid grid-cols-4 gap-x-4 gap-y-2 rounded-xl border border-cyan/50 bg-abyss px-5 py-4 text-center font-mono text-lg text-cyan select-text">
        {code.split('-').map((part, index) => (
          <span key={index}>{part}</span>
        ))}
      </p>
      <div className="flex items-center gap-3">
        <Button onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => setCopied(false))}>Copy the code</Button>
        {copied && <span role="status" className="text-sm text-mute">Copied. Copy something else once you have pasted it.</span>}
      </div>
      <Switch label="I saved the code somewhere safe" checked={saved} onChange={setSaved} />
      <Button primary disabled={!saved} onClick={onDone}>
        Go on
      </Button>
    </div>
  )
}
