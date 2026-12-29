import postgres from 'postgres'
import { createProofs } from './proofs.ts'
import { createSeller } from './seller.ts'
import { createService } from './service.ts'

/** Where the service meets Supabase. Everything secret comes from the project's own settings, nothing is written here. */
declare const Deno: { env: { get: (name: string) => string | undefined }; serve: (handler: (request: Request) => Promise<Response>) => unknown }
declare const EdgeRuntime: { waitUntil: (work: Promise<unknown>) => void }

const setting = (name: string): string => {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`${name} is missing`)
  return value
}
const db = postgres(setting('SUPABASE_DB_URL'), { max: 3, prepare: false, idle_timeout: 20, connect_timeout: 10, onnotice: () => undefined })

Deno.serve(
  createService({
    sql: { query: async (text, values = []) => [...(await db.unsafe(text, [...values]))] as never[] },
    proofs: createProofs(setting('SUPABASE_URL'), setting('SUPABASE_ANON_KEY')),
    gatewayKey: Deno.env.get('JAY_GATEWAY_KEY') ?? null,
    seller: createSeller(Deno.env.get('STRIPE_SECRET_KEY')),
    home: `${setting('SUPABASE_URL')}/functions/v1/jay`,
    later: (work) => EdgeRuntime.waitUntil(work)
  })
)
