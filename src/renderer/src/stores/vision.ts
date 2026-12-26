import { create } from 'zustand'
import { useSystem } from './system'

/** What the camera really delivers, which can differ from what was asked for. */
export interface CameraFeed {
  deviceId: string
  width: number
  height: number
  frameRate: number
  /** The most this camera can do. Missing when it doesn't say. */
  maxHeight?: number
}

interface VisionState {
  /** The user's choice. The camera only runs while this is on and a view shows it. */
  enabled: boolean
  live: boolean
  feed: CameraFeed | null
  error: string | null
  toggle: () => void
}

export const useVision = create<VisionState>()((set, get) => ({
  enabled: false,
  live: false,
  feed: null,
  error: null,
  toggle: () => {
    const { allowCamera } = useSystem.getState().settings
    const enabled = !get().enabled && allowCamera
    set({ enabled, feed: null, error: allowCamera || get().enabled ? null : 'You switched the camera off in Settings, under Privacy.' })
  }
}))

// Switched off in Privacy means off, and it doesn't come back by itself.
useSystem.subscribe(({ settings }) => {
  if (!settings.allowCamera && useVision.getState().enabled) useVision.setState({ enabled: false, live: false, feed: null })
})
