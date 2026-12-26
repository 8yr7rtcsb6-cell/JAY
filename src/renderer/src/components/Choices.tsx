import { useId } from 'react'

interface Option<T extends string> {
  id: T
  name: string
  about?: string
  /** Shown before the name, such as a sample of colours. */
  sample?: React.ReactNode
}

interface Props<T extends string> {
  label: string
  options: readonly Option<T>[]
  value: T
  onChange: (value: T) => void
}

/** One of a few, all visible at once. */
export function Choices<T extends string>({ label, options, value, onChange }: Props<T>): React.JSX.Element {
  const name = useId()
  return (
    <fieldset className="@container">
      <legend className="mb-2">{label}</legend>
      <div className={`grid gap-2 ${options.some(({ about }) => about) ? '@md:grid-cols-2' : 'grid-cols-3'}`}>
        {options.map(({ id, name: title, about, sample }) => (
          <label
            key={id}
            className="relative flex cursor-pointer items-center gap-3 rounded-xl border border-line px-3.5 py-2.5 transition hover:bg-raised has-checked:border-cyan has-checked:bg-cyan/10 has-focus-visible:outline-2 has-focus-visible:outline-cyan"
          >
            <input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} className="sr-only" />
            {sample}
            <span className="min-w-0">
              {title}
              {about && <span className="block text-sm text-mute">{about}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
