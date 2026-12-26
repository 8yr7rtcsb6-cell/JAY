import type { CloudProviderInfo } from '@shared/providers'
import type { CloudConnection } from '@shared/types'
import { Button, ConfirmButton } from '@/components/Button'
import { useCloud } from '@/stores/cloud'
import { LimitField } from './LimitField'
import { ModelPicker } from './ModelPicker'

interface Props {
  info: CloudProviderInfo
  connection: CloudConnection
  /** US dollars this month. */
  spent: number
}

function Link({ href, children }: { href: string; children: string }): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-sm whitespace-nowrap text-cyan underline-offset-3 hover:underline"
    >
      {children}
    </a>
  )
}

export function ProviderItem({ info, connection, spent }: Props): React.JSX.Element {
  const task = useCloud((state) => state.busy[info.id])
  const result = useCloud((state) => state.results[info.id])
  const { check, disconnect, change } = useCloud.getState()
  const { connected, limit, blocked } = connection

  return (
    <li className="border-t border-line py-4">
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="mr-auto text-lg font-medium whitespace-nowrap">
          {info.name}
          {info.company !== info.name && <span className="ml-2 text-sm font-normal text-mute">{info.company}</span>}
        </h3>
        {connected ? (
          <div className="flex items-center gap-1">
            <Button disabled={task !== undefined || blocked !== null} onClick={() => void check('test', info.id)} className="px-3! py-1.5! text-sm">
              {task === 'test' ? 'Testing…' : 'Test'}
            </Button>
            <Button
              disabled={task !== undefined || blocked !== null}
              title="Copy the new key first"
              onClick={() => void check('connect', info.id)}
              className="px-3! py-1.5! text-sm"
            >
              {task === 'connect' ? 'Checking…' : 'Replace key'}
            </Button>
            <ConfirmButton label="Disconnect" target={info.name} onConfirm={() => void disconnect(info.id)} />
          </div>
        ) : (
          <div className="flex items-center gap-4">
            <Link href={info.keysUrl}>Get a key</Link>
            <Button disabled={task !== undefined || blocked !== null} onClick={() => void check('connect', info.id)}>
              {task ? 'Checking…' : 'Paste key'}
            </Button>
          </div>
        )}
      </div>
      {blocked && <p className="mt-2 text-sm text-amber">{blocked}</p>}
      {result && (
        <p role="status" className={`mt-2 animate-enter text-sm ${result.ok ? 'text-mute' : 'text-amber'}`}>
          {result.message}
        </p>
      )}
      {connected && (
        <div className="mt-4 animate-enter space-y-5">
          <ModelPicker connection={connection} />
          <LimitField
            label="Monthly limit"
            spent={spent}
            limit={limit}
            onChange={(next) => void change({ type: 'limit', provider: info.id, limit: next })}
          />
        </div>
      )}
    </li>
  )
}
