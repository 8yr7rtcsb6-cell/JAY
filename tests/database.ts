import { PGlite } from '@electric-sql/pglite'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const MIGRATIONS = join(import.meta.dirname, '..', 'supabase', 'migrations')

/** JAY's migrations in a real Postgres, with just enough of Supabase around them. */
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
