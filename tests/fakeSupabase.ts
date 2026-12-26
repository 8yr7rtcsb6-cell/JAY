import { PGlite } from '@electric-sql/pglite'
import { readdir, readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'

const MIGRATIONS = join(import.meta.dirname, '..', 'supabase', 'migrations')

/** JAY's migrations in a real Postgres, with just enough of Supabase around them: its roles, its users and its pass. */
export async function openDatabase(): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth, public to anon, authenticated;
    create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant execute on all functions in schema auth to anon, authenticated;
    -- Supabase gives its roles everything in public by default, so a forgotten revoke would show here.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `)
  for (const file of (await readdir(MIGRATIONS)).toSorted()) await db.exec(await readFile(join(MIGRATIONS, file), 'utf8'))
  return db
}

export interface Caller {
  role?: string
  method?: string
  /** How many seconds ago they entered the password. */
  ago?: number
}
/** Runs as the API would for this person. */
export async function queryAs<T>(db: PGlite, who: string | null, sql: string, values: unknown[] = [], { role = 'authenticated', method = 'password', ago = 5 }: Caller = {}): Promise<T[]> {
  return db.transaction(async (tx) => {
    const claims = who ? { sub: who, role, amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - ago }] } : {}
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await tx.exec(`set local role ${role}`)
    return (await tx.query<T>(sql, values)).rows
  })
}

export interface FakeUser {
  id: string
  email: string
  password: string
}
interface Pass {
  user: FakeUser
  /** When the password was entered. Renewing a pass keeps it. */
  since: number
}

/** The parts of Supabase's API that signing in and the administration use. The answers come from the database above. */
export function serveSupabase(db: PGlite, users: FakeUser[]): { server: Server; passes: Map<string, Pass>; calls: string[] } {
  const passes = new Map<string, Pass>()
  const calls: string[] = []
  let count = 0
  const enter = (user: FakeUser, since: number): object => {
    const name = `${++count}`
    passes.set(`pass-${name}`, { user, since })
    passes.set(`again-${name}`, { user, since })
    return { access_token: `pass-${name}`, refresh_token: `again-${name}`, expires_in: 3600, user: { id: user.id, email: user.email, user_metadata: {} } }
  }
  const answer = async (path: string, body: Record<string, unknown>, pass: Pass | undefined): Promise<[number, unknown]> => {
    if (path === '/auth/v1/settings') return [200, { external: {} }]
    if (path.endsWith('grant_type=password')) {
      const user = users.find(({ email, password }) => email === body['email'] && password === body['password'])
      if (!user) return [400, { error_code: 'invalid_credentials' }]
      await db.query('update auth.users set last_sign_in_at = now() where id = $1', [user.id])
      return [200, enter(user, Date.now())]
    }
    if (path.endsWith('grant_type=refresh_token')) {
      const known = passes.get(String(body['refresh_token']))
      return known ? [200, enter(known.user, known.since)] : [400, {}]
    }
    if (!pass) return [401, {}]
    if (path.startsWith('/auth/v1/logout')) {
      for (const [name, entry] of passes) if (entry === pass) passes.delete(name)
      return [204, null]
    }
    if (path === '/auth/v1/user') {
      await db.query('update auth.users set raw_user_meta_data = $2 where id = $1', [pass.user.id, JSON.stringify(body['data'])])
      return [200, {}]
    }
    const caller = { ago: Math.round((Date.now() - pass.since) / 1000) }
    const run = async (sql: string, values: unknown[]): Promise<[number, unknown]> => [200, (await queryAs<{ value: unknown }>(db, pass.user.id, sql, values, caller))[0]?.value]
    if (path.endsWith('/rpc/jay_access')) return run('select public.jay_access() as value', [])
    if (path.endsWith('/rpc/jay_admin')) return run('select public.jay_admin($1, $2) as value', [body['action'], JSON.stringify(body['input'])])
    if (path.endsWith('/rpc/jay_claim')) return run('select public.jay_claim($1) as value', [body['code']])
    return [404, {}]
  }
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => {
      const path = request.url ?? ''
      calls.push(path)
      const pass = passes.get((request.headers.authorization ?? '').replace('Bearer ', ''))
      answer(path, text ? (JSON.parse(text) as Record<string, unknown>) : {}, pass).then(
        ([status, value]) => response.writeHead(status).end(value === null ? '' : JSON.stringify(value)),
        (error: unknown) => response.writeHead(400).end(JSON.stringify({ code: error instanceof Error && 'code' in error ? String(error.code) : '' }))
      )
    })
  })
  return { server, passes, calls }
}
