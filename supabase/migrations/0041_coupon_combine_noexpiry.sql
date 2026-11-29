-- 0041 (2026-11-29, Point): coupons can be marked "usable with other promotions / coupons" (combinable; default false =
-- the card keeps showing "ใช้ร่วมกับโปรโมชั่นอื่นไม่ได้"), and ERS series carry ERS AllowUseWithPromotion (allow_promo) as
-- the default when a coupon is made from a series. "No expiry" coupons store use_until = 2099-12-31 (sentinel: every
-- valid_to comparison keeps working; the LINE card / gift page / CRM show "ไม่มีวันหมดอายุ" for >= 2099-01-01).
alter table crm.coupon_templates add column if not exists combinable boolean not null default false;
alter table crm.ers_coupon_series add column if not exists allow_promo boolean;
