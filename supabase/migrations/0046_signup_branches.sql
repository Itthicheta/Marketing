-- 0046 (2026-12-03, Point): the sign-up gift can be limited by sign-up branch, so it can match the branches of its ERS
-- coupon series. coupon_templates.signup_branch_ids: null / empty = every new member (as before); otherwise only members
-- who pick one of these branches on the sign-up form get the gift (line-webhook v22). Set in CRM › กติกาคูปอง (crm-admin
-- v33, template_save); "อัปเดตจาก ERS" fills it with the series' branches. Only meaningful on the on_signup template.
alter table crm.coupon_templates add column if not exists signup_branch_ids int[];
