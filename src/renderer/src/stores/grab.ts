import { create } from 'zustand'
import type { HandCursor } from '@/lib/hands/cursor'

/**
 * Which way hands move an object. A webcam sees sideways and up well but only guesses distance, so
 * a hand always moves things on a surface or a line, never freely through space.
 */
export type HandPath = 'upright' | 'floor' | 'x' | 'y' | 'z'

interface GrabState {
  path: HandPath
  setPath: (path: HandPath) => void
  cursors: HandCursor[]
  /** Id of the object the hands point at. */
  hover: string | null
  held: { id: string; doing: 'move' | 'resize' } | null
}

export const useGrab = create<GrabState>()((set) => ({
  path: 'upright',
  setPath: (path) => set({ path }),
  cursors: [],
  hover: null,
  held: null
}))
