-- 0048 (Point 2026-12-08): ERS customer list with the day and branch each was created, for the Overview
-- "sign-up check" (did each branch get today's customers to register in LINE). Replaced by crm-points-sync on
-- every Mac push (~30 min) from the 30-min ERS Customer copy. created_at = ERS InsertDate, Bangkok wall clock.
create table if not exists crm.ers_customers (
  phone text primary key,
  created_at timestamp not null,
  branch_id int,
  synced_at timestamptz not null default now()
);
create index if not exists ers_customers_created on crm.ers_customers (created_at);
alter table crm.ers_customers enable row level security;
