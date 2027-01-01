import type { BrowserWindow } from 'electron'
import { IPC } from '@shared/ipc'
import type { MediaReply } from '@shared/media'
import { WorkError } from '../engineering/launch'
import { MediaError } from '../media/error'
import { parseMediaId, parseMediaRequest, parsePack } from '../media/parse'
import type { MediaStudio } from '../media/studio'
import { PlanError } from '../plan/plan'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

async function reply<T>(run: () => Promise<T>): Promise<MediaReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (error instanceof WorkError) return { ok: false, message: error.message, ...(error.where.cancelled ? { stopped: true } : {}) }
    if (error instanceof MediaError || error instanceof PlanError) return { ok: false, message: error.message }
    throw error
  }
}

export function registerMedia(handle: Handle, media: MediaStudio): void {
  handle(IPC.mediaState, () => media.state())
  handle(IPC.mediaMake, (_, input) => reply(() => media.make(parseMediaRequest(input))))
  handle(IPC.mediaCancel, () => media.cancel())
  handle(IPC.mediaInstall, (_, input) => reply(() => media.install(parsePack(input))))
  handle(IPC.mediaInstallCancel, () => media.cancelInstall())
  handle(IPC.mediaRemovePack, (_, input) => reply(() => media.removePack(parsePack(input)).then(() => null)))
  handle(IPC.mediaPreview, (_, input) => reply(() => media.preview(parseMediaId(input))))
  handle(IPC.mediaContent, (_, input) => reply(() => media.content(parseMediaId(input))))
  handle(IPC.mediaRemove, (_, input) => reply(() => media.remove(parseMediaId(input)).then(() => null)))
  handle(IPC.mediaSave, (_, input) => reply(() => media.save(parseMediaId(input))))
}
