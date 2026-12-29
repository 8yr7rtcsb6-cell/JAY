-- Four plans, gifts of any of them, and paid periods. JAY before 0.5 knows only Community and Professional, so
-- everything it reads keeps its name and meaning, and what is new stands beside it.

alter table private.members add column access_plan text not null default 'professional' check (access_plan in ('maker', 'professional', 'enterprise'));

-- The person as the payment service knows them. It stays when a subscription ends, so the next one finds them again.
alter table private.accounts add column customer text unique;

alter table private.subscriptions
  add column plan text not null default 'professional' check (plan in ('maker', 'professional')),
  -- `ending` was cancelled and runs out. `unpaid` is a payment that failed, which the service tries again.
  add column state text not null default 'active' check (state in ('active', 'ending', 'unpaid'));

-- Whether JAY takes money. The key of the payment service is a secret of the function and never stands here.
create table private.seller (
  single boolean primary key default true check (single),
  -- Null: nobody is charged. `test`: only administrators see the payments, with made-up cards.
  state text check (state in ('test', 'live')),
  -- What was set up at the payment service: prices, the page for managing, and what its messages are signed with.
  config jsonb not null default '{}'
);
insert into private.seller default values;
alter table private.seller enable row level security;

-- The plan someone pays for right now. A renewal can take a moment to arrive, so an active one has three days of slack.
create function private.paid_plan(who uuid) returns text
language sql stable set search_path = '' as $$
  select s.plan from private.subscriptions s
  where s.account = who and now() >= s.started_at and now() < s.paid_until + case when s.state = 'active' then interval '3 days' else interval '0' end;
$$;

create function private.paid_of(who uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('plan', s.plan, 'billing', s.billing, 'startedAt', private.millis(s.started_at), 'paidUntil', private.millis(s.paid_until), 'state', s.state)
  from private.subscriptions s where s.account = who and private.paid_plan(who) is not null;
$$;

-- The largest plan that a gift, a payment or, while nobody is charged, their own choice gives.
create function private.level_of(who uuid) returns text
language sql stable set search_path = '' as $$
  select case
    when m.suspended_at is not null or m.access = 'revoked' then 'community'
    when m.role = 'owner' then 'enterprise'
    else coalesce((
      select p from (values
        (case when m.access = 'granted' and (m.access_until is null or m.access_until > now()) then m.access_plan end),
        (private.paid_plan(a.id)),
        (case when s.state is distinct from 'live' and (app.settings -> 'openProfessional')::boolean then a.settings #>> '{plan,plan}' end)
      ) as plans (p) where p in ('maker', 'professional', 'enterprise')
      order by array_position(array['maker', 'professional', 'enterprise'], p) desc limit 1
    ), 'community') end
  from private.accounts a cross join private.app app cross join private.seller s left join private.members m on m.user_id = a.id
  where a.id = who;
$$;

-- For JAY before 0.5. To it, any gift is Professional, so it hears nothing of a smaller one.
create or replace function private.plan_of(who uuid) returns text
language sql stable set search_path = '' as $$
  select case when private.level_of(who) in ('professional', 'enterprise') then 'PROFESSIONAL' else 'COMMUNITY' end;
$$;
create function private.old_access(access text, plan text) returns text
language sql immutable set search_path = '' as $$ select case when access = 'granted' and plan = 'maker' then null else access end $$;

create or replace function private.standing_of(who uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'role', m.role, 'access', private.old_access(m.access, m.access_plan), 'until', private.millis(m.access_until),
    'suspended', m.suspended_at is not null,
    -- Once plans cost money, JAY before 0.5 may not open Professional for a click either.
    'settings', case when s.state = 'live' then app.settings || '{"openProfessional": false}' else app.settings end,
    'kind', case when m.role is not null and m.suspended_at is null then 'ADMIN' else private.plan_of(a.id) end,
    'subscription', (select case when p ->> 'plan' = 'professional' then p end from private.paid_of(a.id) p),
    'given', case when m.access = 'granted' then m.access_plan end,
    'paid', private.paid_of(a.id),
    'selling', case when s.state = 'live' or m.role is not null then s.state end
  )
  from private.accounts a cross join private.app app cross join private.seller s left join private.members m on m.user_id = a.id
  where a.id = who;
$$;

-- What the payment service says about a subscription, asked a moment ago. `over` ends it. Answers whose it is.
create function private.record_payment(from_customer text, subscription text, new_plan text, new_billing text, started timestamptz, until timestamptz, new_state text) returns uuid
language plpgsql set search_path = '' as $$
declare
  who uuid;
  known private.subscriptions;
begin
  select id into who from private.accounts where customer = from_customer for update;
  if who is null then return null; end if;
  select * into known from private.subscriptions where account = who;
  if new_state = 'over' then
    -- An old one that ends says nothing about the one that runs.
    delete from private.subscriptions where account = who and reference = subscription;
    if found then insert into private.events (type, account, detail) values ('subscription-ended', who, initcap(known.plan)); end if;
    return who;
  end if;
  insert into private.subscriptions (account, plan, billing, started_at, paid_until, state, reference)
  values (who, new_plan, new_billing, started, until, new_state, subscription)
  on conflict (account) do update set plan = excluded.plan, billing = excluded.billing, started_at = excluded.started_at,
    paid_until = excluded.paid_until, state = excluded.state, reference = excluded.reference;
  if known.reference is distinct from subscription or (known.plan, known.billing, known.state) is distinct from (new_plan, new_billing, new_state) then
    insert into private.events (type, account, detail) values (
      case when known.reference is distinct from subscription then 'subscribed' when new_state = 'unpaid' then 'payment-failed'
        when new_state = 'ending' and known.state <> 'ending' then 'subscription-cancelled' else 'subscription-changed' end,
      who, initcap(new_plan) || ', ' || new_billing);
  end if;
  return who;
end $$;

-- Taking money is the owner's decision alone.
create function private.may_sell(me uuid, fresh boolean) returns jsonb
language plpgsql set search_path = '' as $$
begin
  perform from private.members m where m.user_id = me and m.role = 'owner' and m.suspended_at is null for share;
  if not found then
    perform private.note_refusal(me, 'refused', 'sell');
    return '{"error": "owner-only"}';
  end if;
  return case when fresh then '{"ok": true}'::jsonb else '{"error": "password"}' end;
end $$;

create function private.sell(me uuid, fresh boolean, wanted text, setup jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  allowed jsonb := private.may_sell(me, fresh);
  before text;
begin
  if allowed ? 'error' then return allowed; end if;
  select state into before from private.seller for update;
  if wanted = 'test' and (select config ->> 'mode' from private.seller) = 'live' and exists (select from private.subscriptions) then return '{"error": "paying"}'; end if;
  -- The service's tests are a world of their own: nobody there exists in the real one.
  if wanted is not null and wanted is distinct from (select config ->> 'mode' from private.seller) then
    delete from private.subscriptions;
    update private.accounts set customer = null where customer is not null;
  end if;
  update private.seller set state = wanted, config = coalesce(setup, config);
  if before is distinct from wanted then
    perform private.note(me, case when wanted is null then 'selling-stopped' else 'selling-started' end, null, case wanted when 'test' then 'For trying it out' when 'live' then 'With real money' else '' end);
  end if;
  return '{"ok": true}';
end $$;

-- The one door for administrators. The check stands in one place, so no action can forget it.
create or replace function private.administer(me uuid, fresh boolean, action text, input jsonb default '{}') returns jsonb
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
  level text;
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
      'paying', (select count(*) from private.accounts a where private.paid_plan(a.id) is not null), 'selling', (select state from private.seller),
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
          m.role, m.access, m.access_plan, m.access_until, m.access_note, m.suspended_at
        from private.accounts u left join private.members m on m.user_id = u.id
        where (term = '' or position(term in lower(coalesce(u.email, ''))) > 0)
          and case wanted when 'admins' then m.role is not null when 'granted' then m.access = 'granted' when 'paying' then private.paid_plan(u.id) is not null when 'revoked' then m.access = 'revoked' when 'suspended' then m.suspended_at is not null else true end
      ), page as (select * from found order by created_at desc, id limit 50 offset start)
      select jsonb_build_object('total', (select count(*) from found), 'users', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'email', coalesce(p.email, ''), 'createdAt', private.millis(p.created_at), 'lastSignIn', private.millis(p.last_sign_in_at),
        'confirmed', p.confirmed_at is not null, 'plan', private.plan_of(p.id), 'sessions', (select count(*) from private.sessions s where s.account = p.id and s.expires_at > now()), 'picked', case when p.picked in ('community', 'professional') then p.picked end,
        'level', private.level_of(p.id), 'wish', p.picked, 'paid', private.paid_of(p.id), 'given', case when p.access = 'granted' then p.access_plan end,
        'role', p.role, 'access', private.old_access(p.access, p.access_plan), 'until', private.millis(p.access_until), 'note', coalesce(p.access_note, ''), 'suspended', p.suspended_at is not null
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
    -- JAY before 0.5 doesn't say which plan, because there was only one.
    level := coalesce(input ->> 'plan', 'professional');
    if level not in ('maker', 'professional', 'enterprise') then raise exception 'Unknown plan' using errcode = '22023'; end if;
    update private.members set access = 'granted', access_plan = level, access_until = ends, access_note = remark where user_id = target;
    perform private.note(me, 'granted', target, concat_ws(', ', initcap(level), case when ends is null then 'No end' else 'Until ' || to_char(ends at time zone 'utc', 'YYYY-MM-DD') end, nullif(remark, '')));
  elsif action = 'revoke' then
    if private.paid_plan(target) is not null then return '{"error": "paying"}'; end if;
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
    -- The payments would go on for an account that is gone.
    if exists (select from private.subscriptions where account = target) then return '{"error": "paying"}'; end if;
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
