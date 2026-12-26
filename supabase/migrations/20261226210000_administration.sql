-- JAY's administration: who owns JAY, who helps, who has Professional for free, and what is switched on.
-- Everything lives in `private`, which the API can't reach. Three functions are the only way in, and they
-- decide from the caller's sign-in, never from something the app says about itself.

create table private.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text check (role in ('owner', 'admin')),
  access text check (access in ('granted', 'revoked')),
  access_until timestamptz,
  access_note text not null default '' check (char_length(access_note) <= 200),
  suspended_at timestamptz,
  check (access_until is null or access = 'granted'),
  check (role is null or suspended_at is null)
);
comment on table private.members is 'Only accounts that differ from an ordinary one have a row.';
create unique index one_owner on private.members ((role)) where role = 'owner';

create table private.app (
  single boolean primary key default true check (single),
  -- When the first owner was set up. It never goes back to null, so that can only happen once.
  setup_at timestamptz,
  settings jsonb not null default '{"openProfessional": true, "community": [], "blockedProviders": [], "blockedIntegrations": [], "notice": ""}'
);
insert into private.app default values;

create table private.owner_code (
  single boolean primary key default true check (single),
  -- The code itself is stored nowhere. It has 122 random bits, so a fast hash is enough.
  hash bytea not null,
  until timestamptz not null
);

create table private.admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- No foreign keys: what an account did stays on record after it was deleted.
  actor uuid,
  action text not null,
  subject uuid,
  detail text not null default ''
);
create index admin_log_actor on private.admin_log (actor, at);

alter table private.members enable row level security;
alter table private.app enable row level security;
alter table private.owner_code enable row level security;
alter table private.admin_log enable row level security;
revoke all on private.members, private.app, private.owner_code, private.admin_log from public, anon, authenticated;

create function private.note(actor uuid, action text, subject uuid default null, detail text default '') returns void
language sql set search_path = '' as $$
  insert into private.admin_log (actor, action, subject, detail) values (actor, action, subject, left(detail, 2000));
$$;

-- Refusals are kept once a minute, so nobody can fill the log.
create function private.note_refusal(who uuid, what text, why text) returns void
language sql set search_path = '' as $$
  insert into private.admin_log (actor, action, detail)
  select who, what, left(why, 100)
  where not exists (select from private.admin_log l where l.actor = who and l.action = what and l.at > now() - interval '1 minute');
$$;

-- For the owner, in the SQL editor of the Supabase dashboard: select * from private.new_owner_code();
-- Whoever can run this controls the project anyway. The API can't.
create function private.new_owner_code() returns table (code text, valid_until timestamptz, purpose text)
language plpgsql set search_path = '' as $$
declare
  plain text := upper(replace(gen_random_uuid()::text, '-', ''));
begin
  valid_until := now() + interval '1 hour';
  purpose := case when (select setup_at from private.app) is null then 'First setup' else 'Recovery: moves the ownership to whoever uses it' end;
  insert into private.owner_code (hash, until) values (sha256(convert_to(plain, 'UTF8')), valid_until)
  on conflict (single) do update set hash = excluded.hash, until = excluded.until;
  perform private.note(null, 'code-made', null, purpose);
  code := rtrim(regexp_replace(plain, '(.{4})', '\1-', 'g'), '-');
  return next;
end $$;

-- The password was entered within the last five minutes. Supabase signs this into the pass, and renewing a pass keeps the old time.
create function private.has_fresh_password() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]' end) as method
    where jsonb_typeof(method) = 'object' and method ->> 'method' = 'password'
      and jsonb_typeof(method -> 'timestamp') = 'number' and (method ->> 'timestamp')::numeric > extract(epoch from now()) - 300
  );
$$;

create function private.millis(moment timestamptz) returns bigint
language sql immutable set search_path = '' as $$ select floor(extract(epoch from moment) * 1000)::bigint $$;

-- What an account may do. JAY asks after signing in and once an hour.
create function public.jay_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'role', m.role, 'access', m.access, 'until', private.millis(m.access_until),
    'suspended', m.suspended_at is not null, 'settings', app.settings
  )
  from private.app app left join private.members m on m.user_id = auth.uid()
  where auth.uid() is not null;
$$;

create function public.jay_claim(code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  is_first boolean;
  before uuid;
begin
  if me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if not private.has_fresh_password() then return '{"error": "password"}'; end if;
  if not exists (select from auth.users where id = me and email is not null and email_confirmed_at is not null) then return '{"error": "unconfirmed"}'; end if;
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
  update private.app set setup_at = coalesce(setup_at, now());
  perform private.note(me, case when is_first then 'owner-set-up' else 'owner-recovered' end, before);
  return '{"ok": true}';
end $$;

create function private.clean_settings(input jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  list text;
begin
  if jsonb_typeof(input -> 'openProfessional') is distinct from 'boolean' or jsonb_typeof(input -> 'notice') is distinct from 'string' or char_length(input ->> 'notice') > 300 then
    raise exception 'Invalid settings' using errcode = '22023';
  end if;
  foreach list in array array['community', 'blockedProviders', 'blockedIntegrations'] loop
    if jsonb_typeof(input -> list) is distinct from 'array' then raise exception 'Invalid settings' using errcode = '22023'; end if;
    if jsonb_array_length(input -> list) > 30 or exists (select from jsonb_array_elements(input -> list) e where jsonb_typeof(e) <> 'string' or e #>> '{}' !~ '^[a-z-]{2,30}$') then
      raise exception 'Invalid settings' using errcode = '22023';
    end if;
  end loop;
  return jsonb_build_object('openProfessional', input -> 'openProfessional', 'community', input -> 'community', 'blockedProviders', input -> 'blockedProviders',
    'blockedIntegrations', input -> 'blockedIntegrations', 'notice', btrim(input ->> 'notice'));
end $$;

-- The one door for administrators. The check stands in one place, so no action can forget it.
create function public.jay_admin(action text, input jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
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
  if me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  -- Locked, so that rights taken away at this moment can't be used any more.
  select m.role into my_role from private.members m where m.user_id = me and m.suspended_at is null for share;
  if my_role is null then
    perform private.note_refusal(me, 'refused', action);
    return '{"error": "not-allowed"}';
  end if;

  if action = 'overview' then
    return (select jsonb_build_object(
      'role', my_role, 'setupAt', private.millis(app.setup_at), 'settings', app.settings,
      'users', (select count(*) from auth.users),
      'activeWeek', (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days'),
      'newWeek', (select count(*) from auth.users where created_at > now() - interval '7 days'),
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
        select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at, u.raw_user_meta_data #>> '{jay_plan,plan}' as picked,
          m.role, m.access, m.access_until, m.access_note, m.suspended_at
        from auth.users u left join private.members m on m.user_id = u.id
        where (term = '' or position(term in lower(coalesce(u.email, ''))) > 0)
          and case wanted when 'admins' then m.role is not null when 'granted' then m.access = 'granted' when 'revoked' then m.access = 'revoked' when 'suspended' then m.suspended_at is not null else true end
      ), page as (select * from found order by created_at desc, id limit 50 offset start)
      select jsonb_build_object('total', (select count(*) from found), 'users', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'email', coalesce(p.email, ''), 'createdAt', private.millis(p.created_at), 'lastSignIn', private.millis(p.last_sign_in_at),
        'confirmed', p.email_confirmed_at is not null, 'picked', case when p.picked in ('community', 'professional') then p.picked end,
        'role', p.role, 'access', p.access, 'until', private.millis(p.access_until), 'note', coalesce(p.access_note, ''), 'suspended', p.suspended_at is not null
      ) order by p.created_at desc, p.id) from page p), '[]'))
    );
  elsif action = 'log' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', private.millis(l.at), 'action', l.action, 'detail', l.detail,
      'actor', (select u.email from auth.users u where u.id = l.actor), 'byDashboard', l.actor is null, 'subject', (select u.email from auth.users u where u.id = l.subject), 'hasSubject', l.subject is not null) order by l.id desc)
      from (select * from private.admin_log where id < coalesce((input ->> 'before')::bigint, 9223372036854775807) order by id desc limit 100) l), '[]');
  end if;

  if action not in ('grant', 'revoke', 'reset', 'suspend', 'restore', 'role', 'settings') then raise exception 'Unknown action' using errcode = '22023'; end if;
  if not private.has_fresh_password() then return '{"error": "password"}'; end if;

  if action = 'settings' then
    cleaned := private.clean_settings(input);
    update private.app set settings = cleaned where settings is distinct from cleaned;
    if found then perform private.note(me, 'settings', null, cleaned::text); end if;
    return '{"ok": true}';
  end if;

  target := (input ->> 'id')::uuid;
  -- Holds the account in place until this is done.
  perform from auth.users where id = target for key share;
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
  else
    if input ->> 'role' is distinct from 'admin' and input ->> 'role' is distinct from 'user' then raise exception 'Unknown role' using errcode = '22023'; end if;
    if input ->> 'role' = 'admin' and exists (select from private.members where user_id = target and suspended_at is not null) then return '{"error": "suspended"}'; end if;
    update private.members set role = nullif(input ->> 'role', 'user') where user_id = target;
    perform private.note(me, case when input ->> 'role' = 'admin' then 'made-admin' else 'made-user' end, target);
  end if;
  return '{"ok": true}';
end $$;

-- A suspended account can still read, export and delete its copy, but not add to it.
create or replace function private.stamp_library_item() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from private.members m where m.user_id = new.user_id and m.suspended_at is not null) then
    raise exception 'Suspended' using errcode = 'JY001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  new.revision := nextval('private.library_revision');
  new.changed_at := now();
  return new;
end $$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.jay_access(), public.jay_claim(text), public.jay_admin(text, jsonb) from public, anon;
grant execute on function public.jay_access(), public.jay_claim(text), public.jay_admin(text, jsonb) to authenticated;
