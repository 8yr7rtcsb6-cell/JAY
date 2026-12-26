/** Builds the web page into `dist/web`: the files, and `_worker.js`, which stands in front of them. */
import { build as bundle } from 'esbuild'
import { build } from 'vite'

await build({ configFile: 'web.vite.config.mts' })
await bundle({ entryPoints: ['src/web/worker.ts'], outfile: 'dist/web/_worker.js', bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', legalComments: 'none' })
