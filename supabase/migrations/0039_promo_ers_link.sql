-- 0039 (2026-11-29): a LINE promotion remembers the ERS promotion it was made from (ERS PromotionId) and the ERS
-- details as they were when it was last saved (ers_snapshot: the ers_config.promos entry). The Promotions tab compares
-- both with ERS now: ERS off / gone, LINE dates or branches outside ERS, and fields ERS changed since the save.
alter table crm.promotions add column if not exists ers_promo_id int;
alter table crm.promotions add column if not exists ers_snapshot jsonb;
