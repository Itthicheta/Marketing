-- 0050 (2026-12-10): when the member last paid with points, for the Overview funnel "redeemed a reward".
alter table crm.pos_points add column if not exists last_redeem_at timestamptz;
