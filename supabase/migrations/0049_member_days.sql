-- 0049 (2026-12-10): permanent record of member visits for the Overview sign-up check block B ("using").
-- One row = one member (phone) paying at one branch on one business day. Filled by crm-points-sync from the Mac push
-- (`member_days`, last ~20 days each run, upserted) and never deleted, so date ranges longer than the 14 days kept in
-- crm.pos_bills still work. `at` = first bill time that day (Bangkok wall clock).
create table if not exists crm.member_days (
  phone text not null,
  branch_id int not null,
  d date not null,
  at timestamp,
  synced_at timestamptz not null default now(),
  primary key (phone, branch_id, d)
);
create index if not exists member_days_d on crm.member_days (d);
alter table crm.member_days enable row level security;
