-- Teams: whoever has Enterprise shares it with a few people of their choice. They join with a code, which the owner
-- of the team hands on, and have Enterprise for as long as the owner has it.

create table private.teams (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null unique references private.accounts (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
-- One team per person.
create table private.team_members (
  account uuid primary key references private.accounts (id) on delete cascade,
  team uuid not null references private.teams (id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index team_members_team on private.team_members (team);
create table private.team_invites (
  id uuid primary key default gen_random_uuid(),
  team uuid not null references private.teams (id) on delete cascade,
  -- Only the fingerprint, as with every other code.
  hash bytea not null unique,
  created_at timestamptz not null default now(),
  until timestamptz not null default now() + interval '7 days'
);
create index team_invites_team on private.team_invites (team);
alter table private.teams enable row level security;
alter table private.team_members enable row level security;
alter table private.team_invites enable row level security;

-- What someone has by themselves. A team never counts here, so nobody can pass on what they only have from a team.
alter function private.level_of(uuid) rename to own_level;
create function private.is_closed(who uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select from private.members where user_id = who and (suspended_at is not null or access = 'revoked'));
$$;
create function private.team_plan(who uuid) returns boolean
language sql stable set search_path = '' as $$
  select not private.is_closed(who) and exists (
    select from private.team_members m join private.teams t on t.id = m.team where m.account = who and private.own_level(t.owner) = 'enterprise');
$$;
create function private.level_of(who uuid) returns text
language sql stable set search_path = '' as $$
  select case when private.team_plan(who) then 'enterprise' else private.own_level(who) end;
$$;

create or replace function private.standing_of(who uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    -- JAY before 0.6 doesn't know teams. To it, a place in one is a gift of Enterprise without an end.
    'role', m.role, 'access', case when shared then 'granted' else private.old_access(m.access, m.access_plan) end,
    'until', case when not shared then private.millis(m.access_until) end,
    'suspended', m.suspended_at is not null,
    -- Once plans cost money, JAY before 0.5 may not open Professional for a click either.
    'settings', case when s.state = 'live' then app.settings || '{"openProfessional": false}' else app.settings end,
    'kind', case when m.role is not null and m.suspended_at is null then 'ADMIN' else private.plan_of(a.id) end,
    'subscription', (select case when p ->> 'plan' <> 'maker' then private.old_paid(p) end from private.paid_of(a.id) p),
    'given', case when shared then 'enterprise' when m.access = 'granted' then m.access_plan end,
    -- What the administrator really gave. JAY reads this and the team from 0.6 on.
    'gift', case when m.access = 'granted' then jsonb_build_object('plan', m.access_plan, 'until', private.millis(m.access_until)) end,
    'team', (select jsonb_build_object('name', t.name, 'owner', o.email, 'isOwner', t.owner = a.id, 'isOpen', private.own_level(t.owner) = 'enterprise')
      from private.teams t join private.accounts o on o.id = t.owner
      where t.owner = a.id or t.id = (select x.team from private.team_members x where x.account = a.id)),
    'paid', private.old_paid(private.paid_of(a.id)),
    -- What they really pay for. JAY reads this from 0.5.1 on.
    'pays', private.paid_of(a.id),
    'selling', case when s.state = 'live' or m.role is not null then s.state end
  )
  from private.accounts a cross join private.app app cross join private.seller s cross join lateral private.team_plan(a.id) as shared
    left join private.members m on m.user_id = a.id
  where a.id = who;
$$;

-- What someone sees of their team. Only its owner sees who else is in it.
create function private.team_of(who uuid, seats int) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'mayMake', private.own_level(who) = 'enterprise',
    'team', (select jsonb_build_object(
      'name', t.name, 'owner', o.email, 'isOwner', t.owner = who, 'isOpen', private.own_level(t.owner) = 'enterprise', 'seats', seats,
      'members', case when t.owner = who then coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'email', a.email, 'joinedAt', private.millis(m.joined_at)) order by m.joined_at, a.id)
        from private.team_members m join private.accounts a on a.id = m.account where m.team = t.id), '[]') else '[]' end,
      'invites', case when t.owner = who then coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'until', private.millis(i.until)) order by i.created_at, i.id)
        from private.team_invites i where i.team = t.id and i.until > now()), '[]') else '[]' end)
      from private.teams t join private.accounts o on o.id = t.owner
      where t.owner = who or t.id = (select x.team from private.team_members x where x.account = who)));
$$;

-- Everything someone can do with a team. Says on whose account it has to be noted.
create function private.change_team(me uuid, action text, input jsonb, seats int) returns jsonb
language plpgsql set search_path = '' as $$
declare
  mine private.teams;
  code private.team_invites;
  someone uuid;
  title text := btrim(left(coalesce(input ->> 'name', ''), 60));
begin
  -- One change at a time for each person, and below for each team.
  perform from private.accounts where id = me for update;
  if not found then return '{"error": "gone"}'; end if;

  if action = 'join' then
    if exists (select from private.teams where owner = me) or exists (select from private.team_members where account = me) then return '{"error": "in-team"}'; end if;
    if private.is_closed(me) then return '{"error": "team-closed"}'; end if;
    select t.* into mine from private.teams t join private.team_invites i on i.team = t.id where i.hash = decode(input ->> 'hash', 'hex') for update of t;
    if not found then return '{"error": "team-code"}'; end if;
    -- Again, now that nobody else can use it any more.
    select * into code from private.team_invites where hash = decode(input ->> 'hash', 'hex') and until > now() for update;
    if not found then return '{"error": "team-code"}'; end if;
    if private.own_level(mine.owner) <> 'enterprise' then return '{"error": "team-paused"}'; end if;
    if (select count(*) from private.team_members where team = mine.id) + 1 >= seats then return '{"error": "team-full"}'; end if;
    delete from private.team_invites where id = code.id;
    insert into private.team_members (account, team) values (me, mine.id);
    return jsonb_build_object('type', 'team-joined', 'detail', mine.name);
  elsif action = 'leave' then
    delete from private.team_members where account = me;
    if not found then return '{"error": "no-team"}'; end if;
    return '{"type": "team-left"}';
  elsif action = 'make' then
    if private.own_level(me) <> 'enterprise' then return '{"error": "team-plan"}'; end if;
    if exists (select from private.teams where owner = me) or exists (select from private.team_members where account = me) then return '{"error": "in-team"}'; end if;
    if title = '' then return '{"error": "team-name"}'; end if;
    insert into private.teams (owner, name) values (me, title);
    return jsonb_build_object('type', 'team-made', 'detail', title);
  end if;

  select * into mine from private.teams where owner = me for update;
  if not found then return '{"error": "no-team"}'; end if;
  if action = 'rename' then
    if title = '' then return '{"error": "team-name"}'; end if;
    update private.teams set name = title where id = mine.id;
    return '{}';
  elsif action = 'invite' then
    if private.own_level(me) <> 'enterprise' then return '{"error": "team-plan"}'; end if;
    delete from private.team_invites where team = mine.id and until <= now();
    if (select count(*) from private.team_members where team = mine.id) + (select count(*) from private.team_invites where team = mine.id) + 1 >= seats then return '{"error": "team-full"}'; end if;
    insert into private.team_invites (team, hash) values (mine.id, decode(input ->> 'hash', 'hex'));
    return '{"type": "team-invited"}';
  elsif action = 'uninvite' then
    delete from private.team_invites where id = (input ->> 'id')::uuid and team = mine.id;
    return '{}';
  elsif action = 'remove' then
    delete from private.team_members where account = (input ->> 'id')::uuid and team = mine.id returning account into someone;
    if someone is null then return '{}'; end if;
    -- On record with whoever it happened to, without saying from where.
    insert into private.events (type, account, detail) values ('team-removed', someone, mine.name);
    return '{}';
  elsif action = 'end' then
    insert into private.events (type, account, detail) select 'team-removed', m.account, mine.name from private.team_members m where m.team = mine.id;
    delete from private.teams where id = mine.id;
    return jsonb_build_object('type', 'team-ended', 'detail', mine.name);
  end if;
  raise exception 'Unknown action' using errcode = '22023';
end $$;

revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
