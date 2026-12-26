import { useRef } from 'react'
import { Button } from '@/components/Button'
import { pickedFromInput } from '@/lib/models/gather'
import { useAssets } from '@/stores/assets'

const ACCEPT = '.stl,.obj,.glb,.gltf,.ply,.mtl,.bin,.step,.stp,.png,.jpg,.jpeg,.webp'

interface Props {
  /** Puts the models into the workspace as well. */
  place?: boolean
  primary?: boolean
  className?: string
  children: React.ReactNode
}

export function ImportButton({ place, children, ...look }: Props): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useAssets((state) => state.progress !== null)
  return (
    <>
      <Button {...look} disabled={busy} onClick={() => inputRef.current?.click()}>
        {children}
      </Button>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept={ACCEPT}
        aria-label="Model files"
        onChange={(event) => {
          const { files } = event.target
          if (files) void useAssets.getState().importFiles(pickedFromInput(files), place ? {} : undefined)
          // So the same file can be picked again.
          event.target.value = ''
        }}
      />
    </>
  )
}
