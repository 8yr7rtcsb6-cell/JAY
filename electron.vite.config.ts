import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const shared = resolve(import.meta.dirname, 'src/shared')
const renderer = resolve(import.meta.dirname, 'src/renderer/src')
/** Next to the code but not named in it. ULTRON reads them to find the line of source an error came from. */
const build = { sourcemap: 'hidden' } as const

export default defineConfig({
  main: { build, resolve: { alias: { '@shared': shared } } },
  preload: { build, resolve: { alias: { '@shared': shared } } },
  renderer: {
    build,
    worker: { format: 'es' },
    resolve: { alias: { '@shared': shared, '@': renderer } },
    plugins: [react(), tailwindcss()]
  }
})
