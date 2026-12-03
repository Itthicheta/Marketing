-- 0047 (Point 2026-12-03): a code coupon the member pressed "use" on goes back to unused when the bill it was
-- pressed for is voided. ERS frees the code on a void but keeps no link bill -> code, so the match is:
-- same member (phone), pressed between 30 min before the bill opened and the moment it was voided, and ERS
-- still shows the code active + unused. A re-rung bill that uses the code again shows it used -> nothing reopens.
create table if not exists crm.code_reopens (
  id bigserial primary key,
  coupon_id bigint not null,
  order_id text not null,
  reopened_at timestamptz not null default now(),
  unique (coupon_id, order_id));
alter table crm.code_reopens enable row level security;

-- p = [{order_id, phone, opened_at, voided_at}] (Bangkok wall-clock text) from the Mac push
create or replace function crm.reopen_voided_codes(p jsonb) returns int language plpgsql as $$
declare n int := 0; r record;
begin
  if jsonb_typeof(p) = 'string' then p := (p #>> '{}')::jsonb; end if;   -- the driver may send the array as a JSON string
  if p is null or jsonb_typeof(p) <> 'array' then return 0; end if;
  for r in
    select distinct on (cc.code) cc.code, cc.coupon_id, v.order_id
    from jsonb_to_recordset(p) v(order_id text, phone text, opened_at text, voided_at text)
    join crm.line_members m on m.phone = v.phone
    join crm.coupons c on c.line_user_id = m.line_user_id and c.redeemed_at is not null
    join crm.coupon_codes cc on cc.coupon_id = c.id and cc.shown_at is not null
    join crm.coupon_templates t on t.id = cc.template_id
    join crm.ers_coupon_cards e on e.number = cc.code and e.series_id = t.ers_series_id and e.active and not e.used
    where cc.shown_at >= (v.opened_at::timestamp at time zone 'Asia/Bangkok') - interval '30 minutes'
      and cc.shown_at <= (v.voided_at::timestamp at time zone 'Asia/Bangkok')
      and not exists (select 1 from crm.code_reopens x where x.coupon_id = cc.coupon_id and x.order_id = v.order_id)
    order by cc.code, v.voided_at desc
  loop
    insert into crm.code_reopens (coupon_id, order_id) values (r.coupon_id, r.order_id) on conflict do nothing;
    update crm.coupons set redeemed_at = null where id = r.coupon_id;
    update crm.coupon_codes set coupon_id = null, shown_at = null where code = r.code;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function crm.reopen_voided_codes(jsonb) from public, anon, authenticated;
