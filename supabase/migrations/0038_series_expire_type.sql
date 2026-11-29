-- 0038 (2026-11-29): ERS CouponSeries.ExpireType on crm.ers_coupon_series.
-- Seen in ERS: 1 = fixed series expiry (ExpireDate is real); 0 = no series expiry — ERS stores the start date in
-- ExpireDate as a placeholder, each code carries its own CouponCard.ExpireDate. The CRM "in ERS now" list and the
-- import file (code_batch_file) only trust the series date when expire_type = 1.
alter table crm.ers_coupon_series add column if not exists expire_type smallint;
