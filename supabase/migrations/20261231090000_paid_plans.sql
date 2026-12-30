-- Enterprise can be bought too, and no plan above Community is free to pick any more. The owner can switch
-- free picks on again, and what an administrator gave to someone stays.

alter table private.subscriptions drop constraint subscriptions_plan_check;
alter table private.subscriptions add constraint subscriptions_plan_check check (plan in ('maker', 'professional', 'enterprise'));

alter table private.app alter column settings set default '{"openProfessional": false, "community": [], "blockedProviders": [], "blockedIntegrations": [], "notice": ""}';
update private.app set settings = settings || '{"openProfessional": false}';

-- JAY before 0.5.1 doesn't know that Enterprise is sold. Someone who pays for it has Professional there, not Community.
create function private.old_paid(paid jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when paid ->> 'plan' = 'enterprise' then paid || '{"plan": "professional"}' else paid end;
$$;

create or replace function private.standing_of(who uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'role', m.role, 'access', private.old_access(m.access, m.access_plan), 'until', private.millis(m.access_until),
    'suspended', m.suspended_at is not null,
    -- Once plans cost money, JAY before 0.5 may not open Professional for a click either.
    'settings', case when s.state = 'live' then app.settings || '{"openProfessional": false}' else app.settings end,
    'kind', case when m.role is not null and m.suspended_at is null then 'ADMIN' else private.plan_of(a.id) end,
    'subscription', (select case when p ->> 'plan' <> 'maker' then private.old_paid(p) end from private.paid_of(a.id) p),
    'given', case when m.access = 'granted' then m.access_plan end,
    'paid', private.old_paid(private.paid_of(a.id)),
    -- What they really pay for. JAY reads this from 0.5.1 on.
    'pays', private.paid_of(a.id),
    'selling', case when s.state = 'live' or m.role is not null then s.state end
  )
  from private.accounts a cross join private.app app cross join private.seller s left join private.members m on m.user_id = a.id
  where a.id = who;
$$;

revoke all on function private.old_paid(jsonb) from public, anon, authenticated;
