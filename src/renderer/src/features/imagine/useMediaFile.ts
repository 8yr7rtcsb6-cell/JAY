import { useEffect, useState } from 'react'
import type { MediaItem } from '@shared/media'

/** An address for the file, which stays in memory only while it is shown. */
export function useMediaFile({ id, kind }: Pick<MediaItem, 'id' | 'kind'>, which: 'preview' | 'content'): { url: string | null; error: string | null } {
  const [shown, setShown] = useState<{ url: string | null; error: string | null }>({ url: null, error: null })
  useEffect(() => {
    let url: string | null = null
    let gone = false
    setShown({ url: null, error: null })
    window.jay.media[which](id).then(
      (reply) => {
        if (gone) return
        if (!reply.ok) return setShown({ url: null, error: reply.message })
        const type = which === 'preview' ? (kind === 'picture' ? 'image/jpeg' : 'image/webp') : kind === 'picture' ? 'image/png' : 'video/webm'
        url = URL.createObjectURL(new Blob([reply.value], { type }))
        setShown({ url, error: null })
      },
      () => !gone && setShown({ url: null, error: 'The file couldn’t be opened.' })
    )
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, kind, which])
  return shown
}
