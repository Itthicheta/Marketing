-- 0040 (2026-11-29): a coupon (crm.coupon_templates) keeps a copy of its ERS coupon series as it was when the coupon
-- was last saved with its ERS link (ers_snapshot = the crm.ers_coupon_series row + card_expire). The Coupon rules tab
-- compares it with ERS now ("ต่างจาก ERS: <columns>"), like LINE promotions (0039).
alter table crm.coupon_templates add column if not exists ers_snapshot jsonb;
-- existing linked coupons: snapshot = ERS as it is now
update crm.coupon_templates t set ers_snapshot = (to_jsonb(s) - 'synced_at') ||
  jsonb_build_object('card_expire', (select to_char(max(e.expire_date), 'YYYY-MM-DD') from crm.ers_coupon_cards e where e.series_id = s.series_id))
from crm.ers_coupon_series s where s.series_id = t.ers_series_id and t.ers_snapshot is null;
