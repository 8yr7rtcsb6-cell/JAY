import { PROJECT } from '../shared/project.ts'
import { createGateway } from './gateway.ts'

interface Environment {
  ASSETS: { fetch: (request: Request) => Promise<Response> }
  /** A secret, set where this is hosted and at Supabase alike. */
  JAY_GATEWAY_KEY?: string
  /** For another Supabase project than JAY's own. */
  JAY_SERVICE?: string
}

/** The shape Cloudflare Pages asks for. `scripts/web-server.mjs` runs the same file on any computer. */
const worker = {
  fetch: (request: Request, { ASSETS, JAY_GATEWAY_KEY, JAY_SERVICE }: Environment): Promise<Response> =>
    createGateway({
      project: JAY_SERVICE ? { ...PROJECT, service: JAY_SERVICE } : PROJECT, key: JAY_GATEWAY_KEY,
      files: (wanted) => ASSETS.fetch(wanted),
      visitor: (wanted) => wanted.headers.get('cf-connecting-ip') ?? ''
    })(request)
}
export default worker
