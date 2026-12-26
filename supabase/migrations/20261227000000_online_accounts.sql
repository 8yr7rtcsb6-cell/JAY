-- JAY's own online accounts. The function in `supabase/functions/jay` is the only thing that reaches them: it checks
-- who is asking and hands the account's id to the functions below. Nothing here is open to the API.
-- Supabase Auth only shows that an email address belongs to someone (a link, Google or Apple). It keeps no password for JAY.

create table private.accounts (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and char_length(email) between 3 and 254),
  -- Argon2id with its salt and cost. Null for someone who only came through Google or Apple.
  password_hash text check (password_hash like '$argon2id$%'),
  -- SHA-256 of a code with 160 random bits.
  recovery_hash bytea,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz,
  -- Null until they showed that the address is theirs.
  confirmed_at timestamptz,
  -- The plan they picked, and how long a computer stays signed in.
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 2000)
);

create table private.sessions (
  id uuid primary key default gen_random_uuid(),
  account uuid not null references private.accounts (id) on delete cascade,
  -- SHA-256 of the token. The token itself is only on the person's computer.
  hash bytea not null unique,
  device text not null default '' check (char_length(device) <= 80),
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  idle interval not null,
  expires_at timestamptz not null,
  ends_at timestamptz not null,
  -- When the password was last entered here. Changes by administrators need that to be fresh.
  proved_at timestamptz,
  -- Came in through a link in an email, and may set a new password.
  mailed_at timestamptz
);
create index sessions_account on private.sessions (account);

-- Paid periods. Nothing writes here yet: this release charges nobody.
create table private.subscriptions (
  account uuid primary key references private.accounts (id) on delete cascade,
  billing text not null check (billing in ('monthly', 'annual')),
  started_at timestamptz not null,
  paid_until timestamptz not null check (paid_until > started_at),
  reference text not null default ''
);

create table private.tries (
  -- A hash, so that this isn't a list of addresses.
  key bytea primary key,
  count int not null,
  at timestamptz not null,
  until timestamptz
);

create table private.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  type text not null,
  -- No foreign key: it stays on record after an account was deleted.
  account uuid,
  detail text not null default '',
  device text not null default '',
  -- The first half of the address only.
  network text not null default ''
);
create index events_account on private.events (account, id);
create index events_at on private.events (at);

alter table private.accounts enable row level security;
alter table private.sessions enable row level security;
alter table private.subscriptions enable row level security;
alter table private.tries enable row level security;
alter table private.events enable row level security;

-- The old doors close: nobody comes in with a pass of Supabase Auth any more.
drop function public.jay_access(), public.jay_claim(text), public.jay_admin(text, jsonb), public.push_library_items(json);
drop function private.has_fresh_password();
drop policy "Users read their own items" on public.library_items;
drop policy "Users add their own items" on public.library_items;
drop policy "Users change their own items" on public.library_items;
drop policy "Users delete their own items" on public.library_items;
revoke all on public.library_items from public, anon, authenticated;
-- Both fail when there are rows of accounts from before. There are none in JAY's own project.
alter table public.library_items alter column user_id drop default, drop constraint library_items_user_id_fkey,
  add foreign key (user_id) references private.accounts (id) on delete cascade;
alter table private.members drop constraint members_user_id_fkey,
  add foreign key (user_id) references private.accounts (id) on delete cascade;

-- Counts a try before it is checked, in one step, so that many at once don't slip through. Answers how many
-- seconds to wait, or 0 to go on. After `free` tries each one makes the next wait twice as long.
create function private.take(name text, free int, forget interval, wait interval, longest interval) returns int
language plpgsql set search_path = '' as $$
declare
  me bytea := sha256(convert_to(name, 'UTF8'));
  known private.tries;
begin
  insert into private.tries (key, count, at) values (me, 0, now()) on conflict do nothing;
  select * into known from private.tries where key = me for update;
  if known.until > now() then return ceil(extract(epoch from known.until - now())); end if;
  if known.at < now() - forget then known.count := 0; end if;
  update private.tries set count = known.count + 1, at = now(),
    until = case when known.count + 1 >= free then now() + least(longest, wait * power(2, least(known.count + 1 - free, 20))) end
  where key = me;
  return 0;
end $$;

-- It was right after all. `all_of_it` forgets the earlier ones too.
create function private.give_back(name text, all_of_it boolean) returns void
language plpgsql set search_path = '' as $$
declare
  me bytea := sha256(convert_to(name, 'UTF8'));
begin
  if all_of_it then delete from private.tries where key = me;
  else update private.tries set count = greatest(0, count - 1), until = null where key = me;
  end if;
end $$;

create function private.plan_of(who uuid) returns text
language sql stable set search_path = '' as $$
  select case
    when m.suspended_at is not null or m.access = 'revoked' then 'COMMUNITY'
    when m.role = 'owner' or (m.access = 'granted' and (m.access_until is null or m.access_until > now())) then 'PROFESSIONAL'
    when exists (select from private.subscriptions s where s.account = who and now() between s.started_at and s.paid_until) then 'PROFESSIONAL'
    when (app.settings -> 'openProfessional')::boolean and a.settings #>> '{plan,plan}' = 'professional' then 'PROFESSIONAL'
    else 'COMMUNITY' end
  from private.accounts a cross join private.app app left join private.members m on m.user_id = a.id
  where a.id = who;
$$;

-- What an account may do. JAY asks after signing in and once an hour.
create function private.standing_of(who uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'role', m.role, 'access', m.access, 'until', private.millis(m.access_until),
    'suspended', m.suspended_at is not null, 'settings', app.settings,
    'kind', case when m.role is not null and m.suspended_at is null then 'ADMIN' else private.plan_of(a.id) end,
    'subscription', (select jsonb_build_object('billing', s.billing, 'startedAt', private.millis(s.started_at), 'paidUntil', private.millis(s.paid_until)) from private.subscriptions s where s.account = a.id)
  )
  from private.accounts a cross join private.app app left join private.members m on m.user_id = a.id
  where a.id = who;
$$;

-- Writes an item only if the computer had seen its latest version (`base`).
create function private.push_items(me uuid, items json)
returns table (kind text, id text, revision bigint, accepted boolean)
language plpgsql set search_path = '' as $$
#variable_conflict use_column
declare
  item json;
  latest bigint;
  written bigint;
begin
  if json_array_length(items) > 500 then raise exception 'Too many items' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  for item in select value from json_array_elements(items) loop
    select l.revision into latest from public.library_items l
    where l.user_id = me and l.kind = item ->> 'kind' and l.id = item ->> 'id';
    if latest is not null and latest is distinct from (item ->> 'base')::bigint then
      return query select item ->> 'kind', item ->> 'id', latest, false;
      continue;
    end if;
    insert into public.library_items as l (user_id, kind, id, revision, folder, data)
    values (me, item ->> 'kind', item ->> 'id', 0, item ->> 'folder', case when json_typeof(item -> 'data') = 'null' then null else item -> 'data' end)
    on conflict (user_id, kind, id) do update set folder = excluded.folder, data = excluded.data
    returning l.revision into written;
    return query select item ->> 'kind', item ->> 'id', written, true;
  end loop;
end $$;

-- Makes this account the owner of JAY, with a code only the project's dashboard can make.
create function private.claim(me uuid, fresh boolean, code text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  is_first boolean;
  before uuid;
begin
  if not fresh then return '{"error": "password"}'; end if;
  -- One at a time, so a code can't be used twice.
  select setup_at is null into is_first from private.app for update;
  delete from private.owner_code c
  where c.until > now() and c.hash = sha256(convert_to(upper(regexp_replace(left(coalesce(code, ''), 100), '[^0-9A-Za-z]', '', 'g')), 'UTF8'));
  if not found then
    perform private.note_refusal(me, 'claim-refused', '');
    return '{"error": "code"}';
  end if;
  -- The old account may be in someone else's hands, so neither it nor anyone it made an administrator keeps any rights.
  select user_id into before from private.members where role = 'owner' and user_id <> me;
  update private.members set role = null where role is not null and user_id <> me;
  insert into private.members (user_id, role) values (me, 'owner')
  on conflict (user_id) do update set role = 'owner', suspended_at = null, access = null, access_until = null, access_note = '';
  -- Whoever holds the code controls the project, which says more than a link in an email.
  update private.accounts set confirmed_at = coalesce(confirmed_at, now()) where id = me;
  update private.app set setup_at = coalesce(setup_at, now());
  perform private.note(me, case when is_first then 'owner-set-up' else 'owner-recovered' end, before);
  return '{"ok": true}';
end $$;

-- The one door for administrators. The check stands in one place, so no action can forget it.
create function private.administer(me uuid, fresh boolean, action text, input jsonb default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare
  my_role text;
  target uuid;
  target_role text;
  ends timestamptz;
  remark text;
  wanted text;
  term text;
  start int;
  cleaned jsonb;
begin
  -- Locked, so that rights taken away at this moment can't be used any more.
  select m.role into my_role from private.members m where m.user_id = me and m.suspended_at is null for share;
  if my_role is null then
    perform private.note_refusal(me, 'refused', action);
    return '{"error": "not-allowed"}';
  end if;

  if action = 'overview' then
    return (select jsonb_build_object(
      'role', my_role, 'setupAt', private.millis(app.setup_at), 'settings', app.settings,
      'users', (select count(*) from private.accounts),
      'activeWeek', (select count(*) from private.accounts where last_sign_in_at > now() - interval '7 days'),
      'newWeek', (select count(*) from private.accounts where created_at > now() - interval '7 days'),
      'granted', (select count(*) from private.members where access = 'granted' and (access_until is null or access_until > now())),
      'revoked', (select count(*) from private.members where access = 'revoked'),
      'suspended', (select count(*) from private.members where suspended_at is not null)
    ) from private.app app);
  elsif action = 'users' then
    term := lower(left(coalesce(input ->> 'search', ''), 254));
    start := greatest(0, coalesce((input ->> 'offset')::int, 0));
    wanted := coalesce(input ->> 'filter', 'all');
    return (
      with found as (
        select u.id, u.email, u.created_at, u.last_sign_in_at, u.confirmed_at, u.settings #>> '{plan,plan}' as picked,
          m.role, m.access, m.access_until, m.access_note, m.suspended_at
        from private.accounts u left join private.members m on m.user_id = u.id
        where (term = '' or position(term in lower(coalesce(u.email, ''))) > 0)
          and case wanted when 'admins' then m.role is not null when 'granted' then m.access = 'granted' when 'revoked' then m.access = 'revoked' when 'suspended' then m.suspended_at is not null else true end
      ), page as (select * from found order by created_at desc, id limit 50 offset start)
      select jsonb_build_object('total', (select count(*) from found), 'users', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'email', coalesce(p.email, ''), 'createdAt', private.millis(p.created_at), 'lastSignIn', private.millis(p.last_sign_in_at),
        'confirmed', p.confirmed_at is not null, 'plan', private.plan_of(p.id), 'sessions', (select count(*) from private.sessions s where s.account = p.id and s.expires_at > now()), 'picked', case when p.picked in ('community', 'professional') then p.picked end,
        'role', p.role, 'access', p.access, 'until', private.millis(p.access_until), 'note', coalesce(p.access_note, ''), 'suspended', p.suspended_at is not null
      ) order by p.created_at desc, p.id) from page p), '[]'))
    );
  elsif action = 'log' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', private.millis(l.at), 'action', l.action, 'detail', l.detail,
      'actor', (select u.email from private.accounts u where u.id = l.actor), 'byDashboard', l.actor is null, 'subject', (select u.email from private.accounts u where u.id = l.subject), 'hasSubject', l.subject is not null) order by l.id desc)
      from (select * from private.admin_log where id < coalesce((input ->> 'before')::bigint, 9223372036854775807) order by id desc limit 100) l), '[]');
  elsif action = 'security' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', private.millis(e.at), 'type', e.type, 'detail', e.detail, 'device', e.device, 'network', e.network,
      'email', (select u.email from private.accounts u where u.id = e.account), 'hasAccount', e.account is not null) order by e.id desc)
      from (select * from private.events where id < coalesce((input ->> 'before')::bigint, 9223372036854775807) order by id desc limit 100) e), '[]');
  elsif action = 'status' then
    return jsonb_build_object(
      'sessions', (select count(*) from private.sessions where expires_at > now()),
      'signIns', (select count(*) from private.events where type in ('signed-in', 'registered', 'recovered') and at > now() - interval '1 day'),
      'failures', (select count(*) from private.events where type in ('sign-in-failed', 'recovery-failed') and at > now() - interval '1 day'),
      'paused', (select count(*) from private.tries where until > now()),
      'mailFailures', (select count(*) from private.events where type = 'mail-failed' and at > now() - interval '1 day'),
      'items', (select count(*) from public.library_items where data is not null),
      'bytes', pg_database_size(current_database()), 'postgres', current_setting('server_version'),
      'since', private.millis(pg_postmaster_start_time()));
  end if;

  if action not in ('grant', 'revoke', 'reset', 'suspend', 'restore', 'role', 'settings', 'sign-out', 'delete') then raise exception 'Unknown action' using errcode = '22023'; end if;
  if not fresh then return '{"error": "password"}'; end if;

  if action = 'settings' then
    cleaned := private.clean_settings(input);
    update private.app set settings = cleaned where settings is distinct from cleaned;
    if found then perform private.note(me, 'settings', null, cleaned::text); end if;
    return '{"ok": true}';
  end if;

  target := (input ->> 'id')::uuid;
  -- Holds the account in place until this is done.
  perform from private.accounts where id = target for key share;
  if not found then return '{"error": "gone"}'; end if;
  insert into private.members (user_id) values (target) on conflict do nothing;
  select m.role into target_role from private.members m where m.user_id = target for update;
  if target_role = 'owner' then return '{"error": "owner"}'; end if;
  if my_role <> 'owner' and (action = 'role' or (target_role is not null and target <> me)) then
    perform private.note_refusal(me, 'refused', action);
    return '{"error": "owner-only"}';
  end if;
  if my_role <> 'owner' and target = me then return '{"error": "self"}'; end if;
  remark := btrim(left(coalesce(input ->> 'note', ''), 200));

  if action = 'grant' then
    ends := to_timestamp((input ->> 'until')::double precision / 1000);
    if ends is not null and ends <= now() then return '{"error": "past"}'; end if;
    update private.members set access = 'granted', access_until = ends, access_note = remark where user_id = target;
    perform private.note(me, 'granted', target, concat_ws(', ', case when ends is null then 'No end' else 'Until ' || to_char(ends at time zone 'utc', 'YYYY-MM-DD') end, nullif(remark, '')));
  elsif action = 'revoke' then
    update private.members set access = 'revoked', access_until = null, access_note = remark where user_id = target;
    perform private.note(me, 'revoked', target, remark);
  elsif action = 'reset' then
    update private.members set access = null, access_until = null, access_note = '' where user_id = target;
    perform private.note(me, 'reset', target);
  elsif action = 'suspend' then
    if target_role is not null then return '{"error": "admin"}'; end if;
    update private.members set suspended_at = now() where user_id = target;
    perform private.note(me, 'suspended', target, remark);
  elsif action = 'restore' then
    update private.members set suspended_at = null where user_id = target;
    perform private.note(me, 'restored', target);
  elsif action = 'sign-out' then
    delete from private.sessions where account = target;
    perform private.note(me, 'signed-out', target);
  elsif action = 'delete' then
    if target_role is not null then return '{"error": "admin"}'; end if;
    delete from private.accounts where id = target;
    perform private.note(me, 'deleted', target);
  else
    if input ->> 'role' is distinct from 'admin' and input ->> 'role' is distinct from 'user' then raise exception 'Unknown role' using errcode = '22023'; end if;
    if input ->> 'role' = 'admin' and exists (select from private.members where user_id = target and suspended_at is not null) then return '{"error": "suspended"}'; end if;
    -- Anyone can type someone else's address when they register.
    if input ->> 'role' = 'admin' and not exists (select from private.accounts where id = target and confirmed_at is not null) then return '{"error": "unconfirmed"}'; end if;
    update private.members set role = nullif(input ->> 'role', 'user') where user_id = target;
    perform private.note(me, case when input ->> 'role' = 'admin' then 'made-admin' else 'made-user' end, target);
  end if;
  return '{"ok": true}';
end $$;

revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
