import { useState } from 'react'
import { carriesFiles, pickedFrom } from '@/lib/models/gather'
import { useAssets } from '@/stores/assets'

interface Props {
  /** Where the models go besides the library. Leave it out to only store them. */
  placeAt?: (clientX: number, clientY: number) => [x: number, z: number] | null
  hint: string
  disabled?: boolean
  className?: string
  children: React.ReactNode
}

/** Takes model files and folders that are dragged in from outside of JAY. */
export function DropZone({ placeAt, hint, disabled, className = '', children }: Props): React.JSX.Element {
  const [over, setOver] = useState(false)
  return (
    <div
      className={`relative ${className}`}
      onDragOver={(event) => {
        if (disabled || !carriesFiles(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={(event) => {
        // It also fires when moving onto something inside.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        setOver(false)
        if (disabled || !carriesFiles(event.dataTransfer)) return
        event.preventDefault()
        const at = placeAt?.(event.clientX, event.clientY) ?? undefined
        void pickedFrom(event.dataTransfer).then((files) =>
          useAssets.getState().importFiles(files, placeAt ? { at } : undefined)
        )
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-xl border-2 border-dashed border-cyan bg-abyss/75">
          <p className="font-wide text-xl font-semibold">{hint}</p>
        </div>
      )}
    </div>
  )
}
