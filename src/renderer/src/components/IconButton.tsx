import { Icon, type IconName } from './Icon'

interface Props extends React.ComponentProps<'button'> {
  icon: IconName
  label: string
  /** For toggles. */
  pressed?: boolean
}

export function IconButton({
  icon,
  label,
  pressed,
  className = '',
  ...rest
}: Props): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`no-drag grid size-9 place-items-center rounded-lg text-mute transition hover:bg-raised hover:text-ink active:scale-92 disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-cyan/15 aria-pressed:text-cyan ${className}`}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  )
}
