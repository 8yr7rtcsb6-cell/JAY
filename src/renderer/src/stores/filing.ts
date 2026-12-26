import { create } from 'zustand'
import { flushPersist } from '@/lib/persist'
import type { Folder, ItemRef, Picture } from '@shared/library'

interface FilingState {
  folders: Folder[]
  /** Item id to folder id. */
  filing: Record<string, string>
  pictures: Record<string, Picture>
  hydrate: (saved: Pick<FilingState, 'folders' | 'filing' | 'pictures'>) => void
  /** Returns the id of the new folder. */
  addFolder: (name: string) => string
  renameFolder: (id: string, name: string) => void
  /** What is in it stays, without a folder. */
  removeFolder: (id: string) => void
  file: (items: ItemRef[], folder: string | null) => void
  /** The same for something that was made just now and has to reach the disk first. */
  fileNew: (item: ItemRef, folder: string) => Promise<void>
  setPicture: (item: ItemRef, picture: Uint8Array<ArrayBuffer>, at: number) => void
}

const failed = (error: unknown): void => console.error('Could not save the folders', error)

/** Folders and pictures of 3D scenes and CAD designs. They aren't part of the work, so they have no versions. */
export const useFiling = create<FilingState>()((set, get) => {
  const commit = (folders: Folder[]): void => {
    set({ folders })
    window.jay.library.setFolders(folders).catch(failed)
  }
  return {
    folders: [],
    filing: {},
    pictures: {},
    hydrate: ({ folders, filing, pictures }) => set({ folders, filing, pictures }),
    addFolder: (name) => {
      const folder = { id: crypto.randomUUID(), name }
      commit([...get().folders, folder])
      return folder.id
    },
    renameFolder: (id, name) => commit(get().folders.map((folder) => (folder.id === id ? { id, name } : folder))),
    removeFolder: (id) => {
      set({ filing: Object.fromEntries(Object.entries(get().filing).filter(([, folder]) => folder !== id)) })
      commit(get().folders.filter((folder) => folder.id !== id))
    },
    file: (items, folder) => {
      const filing = { ...get().filing }
      for (const { id } of items) {
        if (folder) filing[id] = folder
        else delete filing[id]
      }
      set({ filing })
      window.jay.library.file(items, folder).catch(failed)
    },
    fileNew: async (item, folder) => {
      await flushPersist()
      get().file([item], folder)
    },
    setPicture: (item, picture, at) => {
      const url = `data:image/webp;base64,${btoa(Array.from(picture, (byte) => String.fromCharCode(byte)).join(''))}`
      set({ pictures: { ...get().pictures, [item.id]: { url, at } } })
      window.jay.library.setPicture(item, picture, at).catch((error: unknown) => console.error('Could not save a picture', error))
    }
  }
})
