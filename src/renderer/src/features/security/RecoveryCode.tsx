import { useState } from 'react'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'

const ABOUT = {
  here: 'If you ever forget your password, this code is the only way back to your work on this computer. Every computer has a code of its own.',
  both: 'If you ever forget your password, this code is the way back: to your online account, and to your work on this computer.',
  online: 'If you ever forget your password, this code opens your online account again.'
}

/** Shown once. Whoever loses this and the password loses the work, and that has to be said plainly. */
export function RecoveryCode({ code, scope = 'here', onDone }: { code: string; scope?: 'here' | 'both' | 'online'; onDone: () => void }): React.JSX.Element {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-4">
      <p>{ABOUT[scope]} Write it down or put it in a password manager. JAY doesn’t keep it and can’t show it again.</p>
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
