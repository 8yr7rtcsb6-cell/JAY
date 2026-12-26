import { useState } from 'react'
import type { CloudConnection, CloudModel, ModelPrice } from '@shared/types'
import { Button } from '@/components/Button'
import { formatPrice, parseMoney } from '@/lib/money'
import { useCloud } from '@/stores/cloud'

/** From this many models on, a search field helps. */
const SEARCH_FROM = 8

interface PriceProps {
  model: CloudModel
  onSave: (price: ModelPrice | null) => void
  onClose: () => void
}

function PriceEditor({ model, onSave, onClose }: PriceProps): React.JSX.Element {
  const [input, setInput] = useState(model.price ? String(model.price.input) : '')
  const [output, setOutput] = useState(model.price ? String(model.price.output) : '')
  const price = { input: parseMoney(input), output: parseMoney(output) }
  const valid = price.input !== undefined && price.output !== undefined

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (price.input === undefined || price.output === undefined) return
        onSave({ input: price.input, output: price.output })
      }}
      className="animate-enter pt-2 pb-3 pl-7"
    >
      <p className="mb-2 text-sm text-mute">US dollars per million tokens</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          autoFocus
          aria-label="Input price"
          placeholder="Input"
          inputMode="decimal"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          className="field w-24! py-1!"
        />
        <input
          aria-label="Output price"
          placeholder="Output"
          inputMode="decimal"
          value={output}
          onChange={(event) => setOutput(event.target.value)}
          className="field w-24! py-1!"
        />
        <Button type="submit" disabled={!valid} className="py-1!">
          Save price
        </Button>
        {model.ownPrice && (
          <Button onClick={() => onSave(null)} className="py-1!">
            Use JAY’s price
          </Button>
        )}
        <Button onClick={onClose} className="bg-transparent! py-1! text-mute!">
          Cancel
        </Button>
      </div>
    </form>
  )
}

function describePrice({ price, ownPrice }: CloudModel): string {
  if (!price) return 'Add price'
  if (price.input === 0 && price.output === 0) return 'Free'
  return `${formatPrice(price.input)} in, ${formatPrice(price.output)} out${ownPrice ? ' (yours)' : ''}`
}

/** Chooses which of a service's models show up in JAY. */
export function ModelPicker({ connection }: { connection: CloudConnection }): React.JSX.Element {
  const { id: provider, models, enabled } = connection
  const change = useCloud((state) => state.change)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)

  const words = query.toLowerCase().split(/\s+/)
  const matches = models.filter(({ id, label }) =>
    words.every((word) => `${id} ${label}`.toLowerCase().includes(word))
  )
  const toggle = (model: string): void => {
    const next = enabled.includes(model)
      ? enabled.filter((id) => id !== model)
      : [...enabled, model]
    void change({ type: 'models', provider, enabled: next })
  }

  if (models.length === 0) {
    return <p className="text-mute">This key has no chat models available.</p>
  }
  return (
    <fieldset>
      <div className="mb-2 flex items-center justify-between gap-4">
        <legend className="float-left">
          Models{' '}
          <span className="text-mute">
            {enabled.length === 0 ? 'Choose the ones you want to use' : `${enabled.length} in use`}
          </span>
        </legend>
        {models.length >= SEARCH_FROM && (
          <input
            type="search"
            aria-label="Search models"
            placeholder={`Search ${models.length} models`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="field w-52! py-1!"
          />
        )}
      </div>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto border-y border-line pr-2">
        {matches.map((model) => (
          <li key={model.id}>
            <div className="flex items-center gap-3 py-1.5">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={enabled.includes(model.id)}
                  onChange={() => toggle(model.id)}
                  className="size-4 shrink-0 accent-cyan"
                />
                <span className="truncate" title={model.id}>
                  {model.label}
                </span>
              </label>
              <button
                type="button"
                title="Per million tokens. Click to change."
                aria-label={`Price of ${model.label}: ${describePrice(model)}. Change`}
                aria-expanded={editing === model.id}
                onClick={() => setEditing(editing === model.id ? null : model.id)}
                className="shrink-0 text-sm text-mute underline-offset-3 transition-colors hover:text-cyan hover:underline"
              >
                {describePrice(model)}
              </button>
            </div>
            {editing === model.id && (
              <PriceEditor
                model={model}
                onClose={() => setEditing(null)}
                onSave={(price) => {
                  setEditing(null)
                  void change({ type: 'price', provider, model: model.id, price })
                }}
              />
            )}
          </li>
        ))}
        {matches.length === 0 && <li className="py-2 text-mute">No model matches “{query}”.</li>}
      </ul>
    </fieldset>
  )
}
