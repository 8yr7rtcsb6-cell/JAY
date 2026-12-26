import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** The web page: signing in and the administration, from the same parts as JAY itself. See `scripts/web.mjs`. */
export default defineConfig({
  root: resolve(import.meta.dirname, 'src/web/page'),
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared'), '@': resolve(import.meta.dirname, 'src/renderer/src') } },
  plugins: [react(), tailwindcss()],
  // Every file on its own, so the page's policy can forbid `data:`.
  build: { outDir: resolve(import.meta.dirname, 'dist/web'), emptyOutDir: true, assetsInlineLimit: 0 }
})
