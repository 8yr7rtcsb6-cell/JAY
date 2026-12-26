import { create } from 'zustand'
import { MAX_PICTURES } from '@shared/camera'
import { MAX_DOCUMENTS, type DocumentInfo } from '@shared/computer'
import type { ProviderStatus } from '@shared/types'
import type { Picture } from '@/lib/camera'
import { viewerFor } from '@/lib/viewer'
import { useSystem } from './system'

/** Older ones make room, so a long session doesn't fill the memory. */
const KEEP = 40

/** What goes along with a message, and the one model that may see it. */
export interface Given {
  ids: string[]
  documents: DocumentInfo[]
  viewer: string
}

/** Reading takes any model. Pictures need one that can see. */
export const ableTo = (provider: ProviderStatus | null, hasPictures: boolean): string[] =>
  !provider ? [] : hasPictures ? provider.vision : [...provider.models, ...provider.cloud]

interface PicturesState {
  /** Everything shown since JAY started, oldest first. Never written to disk. */
  pictures: Picture[]
  /** Ids of the pictures that go along with the next message. */
  attached: string[]
  /** Documents that go along. Their text stays in the main process. */
  documents: DocumentInfo[]
  /** Who the user picked for the next message only. Empty means a model on this computer. */
  chosen: string
  attach: (picture: Picture) => void
  detach: (id: string) => void
  addDocuments: (documents: DocumentInfo[]) => void
  dropDocument: (ref: string) => void
  /** Puts earlier pictures back beside the message box. */
  reuse: (ids: string[]) => void
  choose: (model: string) => void
  /** Hands over the pictures for a message. The permission that came with them ends here. */
  take: () => Given | null
}

export const usePictures = create<PicturesState>()((set, get) => ({
  pictures: [],
  attached: [],
  documents: [],
  chosen: '',
  attach: (picture) => {
    const { pictures, attached } = get()
    if (attached.length >= MAX_PICTURES) return
    set({ pictures: [...pictures, picture].slice(-KEEP), attached: [...attached, picture.id] })
  },
  detach: (id) => {
    const attached = get().attached.filter((entry) => entry !== id)
    set({ attached, ...(attached.length + get().documents.length === 0 ? { chosen: '' } : {}) })
  },
  addDocuments: (added) => {
    const { documents } = get()
    set({ documents: [...documents, ...added.filter(({ ref }) => !documents.some((entry) => entry.ref === ref))].slice(0, MAX_DOCUMENTS) })
  },
  dropDocument: (ref) => {
    const documents = get().documents.filter((entry) => entry.ref !== ref)
    set({ documents, ...(documents.length + get().attached.length === 0 ? { chosen: '' } : {}) })
  },
  reuse: (ids) => {
    const { pictures, attached } = get()
    const known = ids.filter((id) => pictures.some((picture) => picture.id === id))
    set({ attached: [...new Set([...attached, ...known])].slice(0, MAX_PICTURES) })
  },
  choose: (chosen) => set({ chosen }),
  take: () => {
    const { attached, documents, chosen } = get()
    const { settings, provider } = useSystem.getState()
    const viewer = viewerFor(chosen, settings, provider, ableTo(provider, attached.length > 0))
    if (attached.length + documents.length === 0 || !viewer) return null
    set({ attached: [], documents: [], chosen: '' })
    return { ids: attached, documents, viewer }
  }
}))

/** The pictures themselves, for the main process. Ones from an earlier session are gone. */
export const picturesOf = (ids: string[]): string[] =>
  ids.flatMap((id) => usePictures.getState().pictures.find((picture) => picture.id === id)?.data ?? [])
