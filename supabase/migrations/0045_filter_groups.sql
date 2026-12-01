-- 0045 (Point 2026-12-01): audience groups made from the Members filters.
-- * member_groups: kind 'filter' keeps the filters (jsonb, same keys/values as the Members tab: src life freq spend home
--   habit pts cpn bday new), live = re-matched every 30 minutes and before each use, holdout_pct = share kept back from
--   sends (same people every time, by hash) so a send can be compared with people who did not get it.
-- * crm.group_match(filters) = the ONE server copy of the Members-tab filter logic (site/crm/crm.js crmMDefs). Only LINE
--   members with a phone who have not blocked the OA can be in a group.
-- * coupon_send_recipients: who each LINE coupon send went to (+ who was held back) -> results and the overlap guard.
alter table crm.member_groups drop constraint if exists member_groups_kind_check;
alter table crm.member_groups add constraint member_groups_kind_check check (kind in ('list', 'filter'));
alter table crm.member_groups
  add column if not exists filters      jsonb,
  add column if not exists live         boolean not null default false,
  add column if not exists holdout_pct  int not null default 0 check (holdout_pct between 0 and 50),
  add column if not exists created_by   text,
  add column if not exists refreshed_at timestamptz;

create or replace function crm.group_match(f jsonb) returns table (line_user_id text)
language sql stable set search_path = crm, public as $$
  with td as (select (now() at time zone 'Asia/Bangkok')::date d),
  minr as (select coalesce(min(points), 0) p from crm.pos_rewards),
  sp as (select array_agg(spend_thb order by spend_thb) a from crm.pos_member_stats where spend_thb > 0),
  band as (select a[floor(0.4 * (cardinality(a) - 1))::int + 1] p40, a[floor(0.8 * (cardinality(a) - 1))::int + 1] p80 from sp),
  m as (
    select lm.line_user_id, lm.birthday, (lm.linked_at at time zone 'Asia/Bangkok')::date linked,
      (x.points is not null or coalesce(s.visits, 0) > 0) in_ers,
      coalesce(x.points, 0) pts, coalesce(s.visits, 0) visits, coalesce(s.spend_thb, 0) spend,
      coalesce(s.last_visit, (x.last_bill_at at time zone 'Asia/Bangkok')::date) last_d, s.first_visit,
      coalesce(s.weekend_visits, 0) wk, s.slots, s.branch_visits
    from crm.line_members lm
    left join crm.pos_points x on x.phone = lm.phone
    left join crm.pos_member_stats s on s.phone = lm.phone
    where lm.phone is not null and lm.blocked_at is null)
  select m.line_user_id from m cross join td cross join minr cross join band
  where (f->>'src' is null or f->>'src' = case when m.in_ers then 'both' else 'line' end)
    and (f->>'life' is null or case f->>'life'
          when 'lnever' then m.last_d is null
          when 'l30'  then td.d - m.last_d <= 30
          when 'l60'  then td.d - m.last_d between 31 and 60
          when 'l120' then td.d - m.last_d between 61 and 120
          when 'lold' then td.d - m.last_d > 120 else false end)
    and (f->>'freq' is null or case f->>'freq' when 'f1' then m.visits = 1 when 'f23' then m.visits between 2 and 3 when 'f4' then m.visits >= 4 else false end)
    and (f->>'spend' is null or (m.spend > 0 and case f->>'spend'
          when 'top' then m.spend >= band.p80 when 'mid' then m.spend >= band.p40 and m.spend < band.p80
          when 'low' then m.spend < band.p40 else false end))
    and (f->>'home' is null or f->>'home' = (select e.key from jsonb_each_text(coalesce(m.branch_visits, '{}'::jsonb)) e
          where e.value::numeric > 0 order by e.value::numeric desc, e.key::int limit 1))
    and (f->>'habit' is null or (m.visits > 0 and f->>'habit' = case
          when m.wk::numeric / m.visits >= 0.5 then 'we'
          when (coalesce(m.slots[1], 0) + coalesce(m.slots[2], 0) + coalesce(m.slots[3], 0) + coalesce(m.slots[4], 0))::numeric / m.visits >= 0.5 then 'wl'
          else 'wd' end))
    and (f->>'pts' is null or case f->>'pts'
          when 'ready' then minr.p > 0 and m.pts >= minr.p
          when 'near'  then minr.p > 0 and m.pts < minr.p and m.pts >= minr.p - 5 and m.pts > 0
          when 'has'   then m.pts > 0
          when 'none'  then m.pts <= 0 else false end)
    and (f->>'cpn' is null or case f->>'cpn'
          when 'open'  then exists (select 1 from crm.coupons c where c.line_user_id = m.line_user_id and c.redeemed_at is null and c.valid_to >= td.d)
          when 'used'  then exists (select 1 from crm.coupons c where c.line_user_id = m.line_user_id and c.redeemed_at is not null)
          when 'never' then not exists (select 1 from crm.coupons c where c.line_user_id = m.line_user_id) else false end)
    and (f->>'bday' is null or (m.birthday is not null and extract(month from m.birthday)::int =
          case when f->>'bday' = 'this' then extract(month from td.d)::int else (f->>'bday')::int end))
    and (f->>'new' is null or td.d - m.linked <= 30 or td.d - m.first_visit <= 30)
$$;

-- re-match one filter group (live groups always; fixed ones only with force = when saved)
create or replace function crm.group_refresh(gid bigint, force boolean default false) returns int
language plpgsql set search_path = crm, public as $$
declare g record; n int;
begin
  select * into g from crm.member_groups where id = gid and kind = 'filter';
  if not found or not (g.live or force) then return null; end if;
  delete from crm.member_group_members where group_id = gid;
  insert into crm.member_group_members (group_id, line_user_id) select gid, line_user_id from crm.group_match(coalesce(g.filters, '{}'::jsonb));
  get diagnostics n = row_count;
  update crm.member_groups set refreshed_at = now() where id = gid;
  return n;
end $$;
create or replace function crm.groups_refresh_all() returns int
language plpgsql set search_path = crm, public as $$
declare r record; n int := 0;
begin
  for r in select id from crm.member_groups where kind = 'filter' and live loop perform crm.group_refresh(r.id); n := n + 1; end loop;
  return n;
end $$;

-- who a send to this group reaches, and who is held back (the same people each time)
create or replace function crm.group_split(gid bigint) returns table (line_user_id text, held boolean)
language sql stable set search_path = crm, public as $$
  select gm.line_user_id, g.holdout_pct > 0 and abs(hashtext(gm.line_user_id || ':' || gid::text)) % 100 < g.holdout_pct
  from crm.member_group_members gm join crm.member_groups g on g.id = gm.group_id
  join crm.line_members lm on lm.line_user_id = gm.line_user_id
  where gm.group_id = gid and lm.blocked_at is null
$$;

create table if not exists crm.coupon_send_recipients (
  send_id      bigint not null references crm.coupon_sends(id) on delete cascade,
  line_user_id text not null,
  held         boolean not null default false,     -- in the group but kept back from this send
  primary key (send_id, line_user_id)
);
alter table crm.coupon_send_recipients enable row level security;

create or replace function crm.send_record(sid bigint, ids text[], aud text) returns void
language plpgsql set search_path = crm, public as $$
begin
  insert into crm.coupon_send_recipients (send_id, line_user_id, held) select sid, x, false from unnest(ids) x on conflict do nothing;
  if aud ~ '^group:\d+$' then
    insert into crm.coupon_send_recipients (send_id, line_user_id, held)
      select sid, s.line_user_id, true from crm.group_split(substr(aud, 7)::bigint) s where s.held on conflict do nothing;
  end if;
end $$;

-- before a send: how many recipients already hold an unused coupon / got a LINE coupon in the last 7 days / are held back
create or replace function crm.send_overlap(ids text[], aud text) returns table (open_coupon int, recent_send int, held int)
language sql stable set search_path = crm, public as $$
  select
    (select count(distinct c.line_user_id)::int from crm.coupons c where c.line_user_id = any(ids) and c.redeemed_at is null
        and c.valid_to >= (now() at time zone 'Asia/Bangkok')::date),
    (select count(distinct r.line_user_id)::int from crm.coupon_send_recipients r join crm.coupon_sends s on s.id = r.send_id
      where r.line_user_id = any(ids) and not r.held and s.error is null and s.at >= now() - interval '7 days'),
    case when aud ~ '^group:\d+$' then (select count(*)::int from crm.group_split(substr(aud, 7)::bigint) s where s.held) else 0 end
$$;

-- after a send: who came back within 14 days (in-store bill by the member's phone), sent vs held back
create or replace function crm.send_results(aud text default null)
returns table (id bigint, at timestamptz, title text, audience text, sent int, back int, held int, held_back int)
language sql stable set search_path = crm, public as $$
  select s.id, s.at, s.title, s.audience,
    count(*) filter (where not r.held)::int, count(*) filter (where not r.held and v.yes)::int,
    count(*) filter (where r.held)::int, count(*) filter (where r.held and v.yes)::int
  from crm.coupon_sends s join crm.coupon_send_recipients r on r.send_id = s.id
  left join crm.line_members lm on lm.line_user_id = r.line_user_id
  left join lateral (select exists (select 1 from crm.pos_member_visits pv where pv.phone = lm.phone
      and pv.at > s.at and pv.at <= s.at + interval '14 days') yes) v on true
  where s.error is null and (aud is null or s.audience = aud)
  group by s.id order by s.id desc limit 50
$$;

-- live groups stay current without anyone opening the site
select cron.schedule('crm-groups-refresh', '*/30 * * * *', $cron$select crm.groups_refresh_all()$cron$);
