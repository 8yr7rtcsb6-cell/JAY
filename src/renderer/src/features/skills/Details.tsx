import { permissionsOf, type LockedPackage, type SkillCard, type TestResult } from '@shared/skills'
import { Icon } from '@/components/Icon'
import { formatBytes } from '@/features/assets/size'

export function Permissions({ card }: { card: SkillCard }): React.JSX.Element {
  return (
    <ul className="space-y-1">
      {permissionsOf(card).map((line) => (
        <li key={line} className="flex gap-2.5">
          <span aria-hidden className="mt-0.5 text-cyan"><Icon name="shield" /></span>
          {line}
        </li>
      ))}
    </ul>
  )
}

export function TestList({ results }: { results: TestResult[] }): React.JSX.Element {
  if (results.length === 0) return <p className="text-mute">Not tested yet.</p>
  const failed = results.filter(({ ok }) => !ok).length
  return (
    <>
      <p className="mb-2 text-mute">
        {failed === 0 ? `All ${results.length} passed.` : `${failed} of ${results.length} failed.`} They ran in the sandbox, without the internet.
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {results.map(({ name, ok, error, by }, index) => (
          <li key={index} className="py-2.5">
            <div className="flex items-start gap-2.5">
              <span className={ok ? 'text-cyan' : 'text-amber'}><Icon name={ok ? 'check' : 'close'} /></span>
              <p className="min-w-0 flex-1 wrap-anywhere">
                <span className="sr-only">{ok ? 'Passed: ' : 'Failed: '}</span>
                {name}
              </p>
              <span className="shrink-0 text-sm text-mute">{by === 'jay' ? 'JAY’s check' : 'Its own test'}</span>
            </div>
            {error && <pre className="mt-1.5 ml-7.5 overflow-x-auto font-mono text-sm whitespace-pre-wrap text-amber select-text">{error}</pre>}
          </li>
        ))}
      </ul>
    </>
  )
}

export function PackageList({ lock }: { lock: LockedPackage[] }): React.JSX.Element {
  if (lock.length === 0) return <p className="text-mute">It has none. Everything it does stands in its own code.</p>
  return (
    <table className="w-full text-left">
      <thead className="text-sm text-mute">
        <tr className="border-b border-line">
          <th className="py-2 pr-4 font-normal">Package</th>
          <th className="py-2 pr-4 font-normal">Version</th>
          <th className="py-2 pr-4 font-normal">Licence</th>
          <th className="py-2 text-right font-normal">Size</th>
        </tr>
      </thead>
      <tbody>
        {lock.map(({ name, version, licence, bytes, direct, warnings }) => (
          <tr key={`${name} ${version}`} className="border-b border-line align-top">
            <td className="py-2 pr-4 wrap-anywhere">
              {name}
              {!direct && <span className="block text-sm text-mute">Needed by another package</span>}
              {warnings.map((warning) => <span key={warning} className="block text-sm text-amber">{warning}</span>)}
            </td>
            <td className="py-2 pr-4 tabular-nums">{version}</td>
            <td className="py-2 pr-4">{licence}</td>
            <td className="py-2 text-right whitespace-nowrap tabular-nums">{formatBytes(bytes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
