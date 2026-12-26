import { desktopCapturer, systemPreferences, type NativeImage } from 'electron'
import { PICTURE_EDGE } from '@shared/camera'
import type { ScreenPicture, ScreenSource } from '@shared/computer'
import { ComputerError } from './error'

const PREVIEW = { width: 320, height: 200 }
const QUALITY = 85

export interface Screen {
  sources: () => Promise<ScreenSource[]>
  look: (id: string) => Promise<ScreenPicture>
}

const jpeg = (image: NativeImage): string => image.toJPEG(QUALITY).toString('base64')

/** `own` is JAY's window, which nobody needs a picture of. */
export function createScreen(own: () => string | undefined): Screen {
  const list = async (size: Electron.Size): Promise<Electron.DesktopCapturerSource[]> => {
    if (process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) {
      throw new ComputerError('macOS doesn’t let JAY see the screen. Allow it in System Settings, Privacy & Security, Screen Recording, and open JAY again.')
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: size })
      return sources.filter(({ id, thumbnail }) => id !== own() && !thumbnail.isEmpty())
    } catch {
      throw new ComputerError('This computer doesn’t let JAY see the screen.')
    }
  }
  return {
    async sources() {
      return (await list(PREVIEW)).map(({ id, name, thumbnail }) => ({ id, name: name || 'Without a name', kind: id.startsWith('screen:') ? 'screen' : 'window', preview: jpeg(thumbnail) }))
    },
    async look(id) {
      const source = (await list({ width: PICTURE_EDGE, height: PICTURE_EDGE })).find((entry) => entry.id === id)
      if (!source) throw new ComputerError(id.startsWith('screen:') ? 'I couldn’t get a picture of that screen. Try again.' : 'That window is closed or hidden now. Pick another one.')
      return { name: source.name, data: jpeg(source.thumbnail), ...source.thumbnail.getSize() }
    }
  }
}
