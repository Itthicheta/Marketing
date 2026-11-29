-- 0042 (2026-11-29, Point): the sign-up gift is a coupon like any other. coupon_templates.on_signup = "given when a
-- member registers" (at most one template; crm-admin clears the others). line-webhook /signup issues it when the
-- template is on_signup AND active (replaces crm.settings signup_reward / reward_text / reward_days, which stay only
-- as history). The existing gift (เก๊กฮวย, currently off) becomes template "เก๊กฮวยฟรี 1 แก้ว (มูลค่า 69 บาท)", linked to
-- ERS coupon series 9 ("สมัคร CRM @Line รับฟรี น้ำเก็กฮวย 1แก้ว"), start bill day +1, 14 days, active = old switch.
alter table crm.coupon_templates add column if not exists on_signup boolean not null default false;
insert into crm.coupon_templates (title, detail, start_after_days, valid_days, active, giftable, on_signup, ers_series_id, use_codes, combinable)
select coalesce((select value from crm.settings where key = 'reward_text'), 'เก๊กฮวยฟรี 1 แก้ว'), null, 1,
       coalesce((select value::int from crm.settings where key = 'reward_days'), 14),
       coalesce((select value from crm.settings where key = 'signup_reward'), 'off') = 'on', false, true,
       (select series_id from crm.ers_coupon_series where series_id = 9), false,
       coalesce((select allow_promo from crm.ers_coupon_series where series_id = 9), false)
where not exists (select 1 from crm.coupon_templates where on_signup);
update crm.coupon_templates t set ers_snapshot = (to_jsonb(s) - 'synced_at') ||
  jsonb_build_object('card_expire', (select to_char(max(e.expire_date), 'YYYY-MM-DD') from crm.ers_coupon_cards e where e.series_id = s.series_id))
from crm.ers_coupon_series s where s.series_id = t.ers_series_id and t.on_signup and t.ers_snapshot is null;
