interface Props<T extends string> {
  label: string
  tabs: readonly { id: T; label: string }[]
  value: T
  onChange: (value: T) => void
}

export function SubTabs<T extends string>({ label, tabs, value, onChange }: Props<T>): React.JSX.Element {
  return (
    <div role="tablist" aria-label={label} className="-ml-3 flex flex-wrap">
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={tab.id === value} onClick={() => onChange(tab.id)} className="rounded-lg px-3 py-1.5 text-mute transition hover:text-ink aria-selected:bg-raised aria-selected:text-cyan">
          {tab.label}
        </button>
      ))}
    </div>
  )
}
