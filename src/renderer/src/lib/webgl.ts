import type { WebGLRenderer } from 'three'

interface Graphics {
  works: boolean
  /** What draws the picture, as the driver names it. */
  renderer: string
}
let known: Graphics | null = null

/** A context of its own takes a while and a piece of the graphics memory, so it is made only once. */
export function graphics(): Graphics {
  if (known) return known
  const context = document.createElement('canvas').getContext('webgl2')
  const details = context?.getExtension('WEBGL_debug_renderer_info')
  known = { works: context !== null, renderer: details ? String(context?.getParameter(details.UNMASKED_RENDERER_WEBGL)) : '' }
  // Giving it back takes the driver a moment too, so that waits until nobody does.
  requestIdleCallback(() => context?.getExtension('WEBGL_lose_context')?.loseContext())
  return known
}

/** React Three Fiber creates the renderer later, where a failure can't be caught. */
export const hasWebGl = (): boolean => graphics().works

/**
 * Three.js asks the driver after each shader whether it is all right, and has to wait for the answer.
 * That is for whoever writes shaders, so only while developing.
 */
export function trustShaders(renderer: WebGLRenderer): void {
  renderer.debug.checkShaderErrors = import.meta.env.DEV
}
