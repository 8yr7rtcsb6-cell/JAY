import { PLAN_NAMES, firstWith } from '@shared/plans'
import { missingFor, requestOf, useMedia } from '@/stores/media'
import { usePlan } from '@/stores/plan'
import { useUi } from '@/stores/ui'
import type { MediaWish } from './mediaWords'

/** Starts it when everything is there, and otherwise says what is missing. Returns JAY's answer. */
export async function runMediaWish({ kind, prompt, seconds }: MediaWish): Promise<string> {
  const media = useMedia.getState()
  await media.load()
  media.edit({ kind, prompt, from: null, ...(seconds ? { seconds } : {}) })
  media.select(null)
  useUi.getState().go('imagine')
  const { state, draft } = useMedia.getState()
  const thing = kind === 'picture' ? 'picture' : 'video'
  if (!state) return 'I couldn’t open Imagine. Try again.'
  if (state.unsupported) return state.unsupported
  const { access } = usePlan.getState()
  if (!access.premium.media) return `Making pictures and videos belongs to ${PLAN_NAMES[firstWith('media')]}. Your words are in Imagine.`
  const request = requestOf(draft)
  if (missingFor(state, request).length > 0) return `I need a download before I can make a ${thing}. Your words are ready in Imagine.`
  if (state.progress) return `I’m still making something. Your words are ready in Imagine for afterwards.`
  void media.make()
  const shorter = kind === 'video' && seconds !== null && request.seconds < seconds ? ` It will be ${request.seconds} seconds long, ${access.limits.media.videoSeconds < seconds ? 'the most your plan allows' : 'the closest I can make'}.` : ''
  return `I’m making your ${thing} now. It appears in Imagine.${shorter}`
}
