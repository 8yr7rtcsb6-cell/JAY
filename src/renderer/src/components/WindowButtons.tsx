import { IconButton } from './IconButton'

/** The system draws them on a Mac. */
export function WindowButtons(): React.JSX.Element | null {
  if (window.jay.platform === 'darwin') return null
  return (
    <div className="flex shrink-0">
      <IconButton icon="minimize" label="Minimize" onClick={() => void window.jay.window.action('minimize')} />
      <IconButton icon="maximize" label="Maximize" onClick={() => void window.jay.window.action('toggle-maximize')} />
      <IconButton icon="close" label="Close" onClick={() => void window.jay.window.action('close')} />
    </div>
  )
}
