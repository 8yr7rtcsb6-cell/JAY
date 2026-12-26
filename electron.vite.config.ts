import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

const shared = resolve(import.meta.dirname, 'src/shared')
const renderer = resolve(import.meta.dirname, 'src/renderer/src')

/** Production-only CSP. Dev needs inline scripts and websockets for hot reload. */
function contentSecurityPolicy(): Plugin {
  const policy = [
    "default-src 'none'",
    // WebAssembly only, for hand tracking. It doesn't allow eval.
    "script-src 'self' 'wasm-unsafe-eval'",
    // Files that come with the app, and imported models from memory. The main process blocks
    // everything else as well, see window.ts.
    "connect-src 'self' blob: data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
  return {
    name: 'jay:csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend'
      }
    ]
  }
}

export default defineConfig({
  main: { resolve: { alias: { '@shared': shared } } },
  preload: { resolve: { alias: { '@shared': shared } } },
  renderer: {
    worker: { format: 'es' },
    resolve: { alias: { '@shared': shared, '@': renderer } },
    plugins: [react(), tailwindcss(), contentSecurityPolicy()]
  }
})
