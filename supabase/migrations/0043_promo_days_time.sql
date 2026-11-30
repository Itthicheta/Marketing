-- 0043 (2026-11-30, Point): a LINE promotion carries its own days and time, like ERS PromotionDays / PromotionTime.
-- use_days = ISO weekdays 1 (Mon) – 7 (Sun), empty = every day; use_from / use_to = Bangkok time, null = all day.
-- The LINE promotion card shows them ("เฉพาะ จันทร์–ศุกร์ 09:00–14:00 น."); the list is still shown every day in its dates.
alter table crm.promotions add column if not exists use_days smallint[] not null default '{}';
alter table crm.promotions add column if not exists use_from time;
alter table crm.promotions add column if not exists use_to time;
alter table crm.promotions drop constraint if exists promotions_use_days_chk;
alter table crm.promotions add constraint promotions_use_days_chk check (use_days <@ array[1,2,3,4,5,6,7]::smallint[]);
-- existing LINE promotions linked to ERS take the days / time of the ERS promotion they were saved from
update crm.promotions p set
  use_days = case when (p.ers_snapshot->>'byday')::boolean
                  then array(select distinct trim(d)::smallint from unnest(string_to_array(p.ers_snapshot->>'days', ',')) d where trim(d) ~ '^[1-7]$' order by 1)
                  else '{}' end,
  use_from = case when (p.ers_snapshot->>'usetime')::boolean then nullif(p.ers_snapshot->>'t_from', '')::time end,
  use_to   = case when (p.ers_snapshot->>'usetime')::boolean then nullif(p.ers_snapshot->>'t_to', '')::time end
where p.ers_snapshot is not null;
