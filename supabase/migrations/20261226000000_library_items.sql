-- The cloud copy of JAY's library. JAY works from its own SQLite file; this holds what the user chose
-- to have on more than one computer. API keys, settings, machines and files never come here.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create sequence private.library_revision;

create table public.library_items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('memories', 'conversations', 'projects', 'designs', 'councils')),
  id text not null check (char_length(id) between 1 and 100),
  -- Rises with every change, so a computer can ask for what it hasn't seen.
  revision bigint not null,
  changed_at timestamptz not null default now(),
  folder text check (char_length(folder) <= 200),
  -- `json` and not `jsonb`, so the item comes back exactly as it was sent. Null means deleted.
  data json check (octet_length(data::text) <= 5000000),
  primary key (user_id, kind, id)
);
comment on table public.library_items is 'Cloud copy of the JAY library. Each user sees only their own rows.';
create unique index library_items_revision on public.library_items (user_id, revision);

-- One writer per user at a time. Otherwise a lower revision could become visible after a higher one,
-- and a computer that already asked would never see it.
create function private.stamp_library_item() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  new.revision := nextval('private.library_revision');
  new.changed_at := now();
  return new;
end $$;
revoke all on function private.stamp_library_item() from public, anon, authenticated;
create trigger stamp before insert or update on public.library_items
for each row execute function private.stamp_library_item();

alter table public.library_items enable row level security;
create policy "Users read their own items" on public.library_items for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add their own items" on public.library_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users change their own items" on public.library_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users delete their own items" on public.library_items for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.library_items from anon, authenticated;
grant select, insert, update, delete on public.library_items to authenticated;

-- Writes an item only if the computer had seen its latest version (`base`). Runs as the caller, so
-- the policies above apply.
create function public.push_library_items(items json)
returns table (kind text, id text, revision bigint, accepted boolean)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  item json;
  latest bigint;
  written bigint;
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if json_array_length(items) > 500 then raise exception 'Too many items' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  for item in select value from json_array_elements(items) loop
    select l.revision into latest from public.library_items l
    where l.user_id = auth.uid() and l.kind = item ->> 'kind' and l.id = item ->> 'id';
    if latest is not null and latest is distinct from (item ->> 'base')::bigint then
      return query select item ->> 'kind', item ->> 'id', latest, false;
      continue;
    end if;
    insert into public.library_items as l (user_id, kind, id, revision, folder, data)
    values (auth.uid(), item ->> 'kind', item ->> 'id', 0, item ->> 'folder', case when json_typeof(item -> 'data') = 'null' then null else item -> 'data' end)
    on conflict (user_id, kind, id) do update set folder = excluded.folder, data = excluded.data
    returning l.revision into written;
    return query select item ->> 'kind', item ->> 'id', written, true;
  end loop;
end $$;
revoke all on function public.push_library_items(json) from public, anon;
grant execute on function public.push_library_items(json) to authenticated;
