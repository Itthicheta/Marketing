// crm-admin — the CRM area of the sales site (Point 2026-11-18). Config, members, promotions, rewards,
// promotional LINE coupon sends, results and insights for the LINE member program.
// Caller: the sales site's Pages Function /api/crm (behind the whole-site login), which adds
//   x-admin-key  = Pages secret CRM_ADMIN_KEY   (sha256 must equal crm.settings.admin_key_sha256)
//   x-admin-user = the logged-in user name      (written to crm.admin_log / crm.coupon_sends)
// One door: POST {op, ...}. Reads: overview, members, member_visits, config, sends. Writes (all logged): set_setting,
// promo_save, promo_delete, reward_save, test_points_save, test_points_delete, change_phone,
// coupon_preview, coupon_send. coupon_send needs `expect` = the recipient count the page showed in
// the preview, so a send never reaches more people than were confirmed.
// Secrets: LINE_CHANNEL_ID + LINE_CHANNEL_SECRET (token minted here) or LINE_CHANNEL_ACCESS_TOKEN.
// verify_jwt = false (the admin key is the guard).
// v10 (2026-11-20): op member_visits {phone} = one row per visit. v9: members returns dine_visits. v8: pax / med_bowls / med_pax. v7: branch_visits + branch initials. v6: coupon_send takes reward (validReward), usageCondition (≤100, staff check it) and maxUse (1 | -1).
// v11 (2026-11-20, 0025): coupon rules — reads rules_data; writes template_save, rule_save, rule_toggle, rule_preview
// (draft rule inside a rolled-back transaction, last 14 days, ignores armed_at), group_save, group_delete.
// v14 (0027): rules take require_clean (default true).
// v15 (0030, 2026-11-24): coupons carry a use window — use_from / use_to (HH:MM, Bangkok) and use_days (ISO 1–7);
// template_save changes them only when the payload has use_days (the on/off switch sends none, so it keeps them).
// v41 (2026-12-10): signup_check {cum} starts at the first ERS member (was the first LINE sign-up).
// v40 (2026-12-10, 0050): overview returns the funnel f_added / f_signed / f_ers / f_paid / f_back / f_redeem.
// v39 (2026-12-10, 0049): signup_check block B = every member visit from crm.member_days (kept for good) as on / reg / no
// (LINE before that day / joined that day / not on LINE), `later` on those rows = new ERS member that day; g5 and vok are gone.
// v38 (2026-12-10): signup_check takes {from} for a date range and returns pid (person number within the answer).
// v37 (2026-12-09): rules_data templates carry `held` = coupons given out, still usable, with no code taken yet (codes are
// taken when the member presses use), so the page can show ready codes minus coupons already promised.
// v36 (2026-12-08): signup_check judges each event on its own day in six groups (see signupCheck) and takes {cum:true}.
// v35 (2026-12-08, 0048): op signup_check {date} = per-branch sign-up check for the Overview (LINE vs ERS vs paying members).
// v32 (2026-12-01, 0045): coupon audience group:<id> (live groups re-matched, hold-out left out); coupon_preview returns overlap;
// coupon_send records its recipients in crm.coupon_send_recipients (never in admin_log).
// v31 (2026-12-01): pos_setup returns sends = LINE coupons sent and still usable (no audience), for the Final rules page.
// v30 (2026-11-30): members scope 'all' = every LINE friend (with or without a phone) + every ERS phone not on LINE, one row
// each (limit 5000), plus min_reward (cheapest point reward) for the Members tab filters.
// v29 (2026-11-30, 0043): promotions carry use_days (ISO 1–7, empty = every day) + use_from / use_to (HH:MM, null = all
// day); promo_save changes them only when the payload has use_days (the on/off switch sends none, so it keeps them).
// v33 (2026-12-03, 0046): coupons carry signup_branch_ids (template_save, edit form): the sign-up gift only for members who
// sign up at those branches; empty = everyone.
// v28 (2026-11-29, 0042): coupons carry on_signup (template_save, edit form; one at most); config returns signup_coupon
// and ers_rewards (ers_config.rewards_all); pos_setup's signup_reward / reward_text come from the on_signup coupon.
// v27 (2026-11-29, 0041): coupons carry combinable (template_save sets it from the edit form); ers_series carry allow_promo.
// v26 (2026-11-29, 0040): coupons carry ers_snapshot (rules_data returns it); template_save with the ERS link (edit form)
// re-copies that ERS series (row + card_expire) into it.
// v25 (2026-11-29, 0039): promotions carry ers_promo_id + ers_snapshot (config returns them); promo_save takes ers_promo_id
// (edit form only) and snapshots that ERS promotion from ers_config itself.
// v24 (2026-11-29): config adds ers_promos (+ at) from ers_config; rules_data ers_series adds start / discount fields and
// per-series ERS code counts (cards, cards_live = on and unused, cards_used), expire_type (0038) and card_expire. Both feed
// the "อยู่ใน ERS ตอนนี้" lists. code_batch_file: the coupon's current series; ExpireType 0 -> codes' own expiry / use_until.
// v23 (2026-11-26, 0037): batches carry match counts against ERS (matched / missing / wrong series / off / shown / used /
// fraud / cancelled, cancelled-but-still-live-in-ERS) and the last ERS check time; code_batch_delete {batch_id, confirm?}
// removes a batch outright when nothing reached ERS or LINE, else (with confirm) cancels it; code_batch_codes {batch_id}
// lists a batch's codes with their state; codes_report also lists unused ERS codes in the series that we never made.
// v22 (2026-11-26, 0036): code_batch_file writes ERS's own import layout (CouponCardList.xls, 8 columns, .xls);
// image_upload {data (base64), type} stores a JPEG/PNG (max 1 MB) in the public Storage bucket crm-images and
// returns its https link (LINE coupon / promotion pictures).
// v21 (2026-11-26, 0035): unique coupon codes. Templates carry ers_series_id + use_codes (template_save, edit form only);
// rules_data adds ers_series, per-coupon code counts and recent batches; code_batch_create {template_id, n} makes n new
// 8-digit codes (first digit 1-9, unique forever); code_batch_file {batch_id} returns the batch as an .xlsx (base64) for
// the ERS import; codes_report {template_id} lists codes to check (shown, used, fraud, wrong series, off, used-not-ours).
// v20 (2026-11-26, 0034): templates carry issue_from (first day a bill can earn) and use_until (fixed last use day; wins over valid_days).
// v19 (2026-11-25, 0033): templates carry issue_until (last day a bill can earn the coupon); template_save sets it when sent.
// v18 (2026-11-25, 0032): templates carry giftable (per-coupon gift switch); template_save sets it when the payload has it.
// v17 (2026-11-25, 0031): members -> coupons[].gift_from ("name · phone" of the sender) and gifts_out[] (coupon gifts sent).
// v16 (2026-11-24): ตั้งค่า POS checklist — read pos_setup (ERS snapshot crm.settings 'ers_config' from crm-points-sync v12,
// manual ticks 'pos_manual', our own switches); write pos_tick {key, done} (logged).
// v13 (0026): a rule is by product (categories) OR by bill amount (min_spend), never both; multi = more than one coupon per bill.
// v12: template_delete {id, withdraw?} (409 field "withdraw" while copies are still usable on cards), rule_delete {id}.
import postgres from "npm:postgres@3.4.5";
import * as XLSX from "npm:xlsx@0.18.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const FIXED_TOKEN = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
const CHANNEL_ID = Deno.env.get("LINE_CHANNEL_ID") ?? "";
const CHANNEL_SECRET = Deno.env.get("LINE_CHANNEL_SECRET") ?? "";
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ERS_COUPON_TYPE: Record<number, string> = { 1: "Cash Card" };   // CouponSeries.CouponType -> label in ERS's file (seen 2026-11-26)

// settings the page may change (everything else in crm.settings is wiring, not config)
const EDITABLE: Record<string, (v: string) => boolean> = {
  brand_name: (v) => v.length >= 2 && v.length <= 40,
  reward_text: (v) => v.length >= 2 && v.length <= 60,
  reward_days: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 90,
  points_expiry_note: (v) => v.length <= 60,
  signup_push: (v) => v === "on" || v === "off",
  signup_reward: (v) => v === "on" || v === "off",
  coupon_gifts: (v) => v === "on" || v === "off",   // 0031: member-to-member coupon gifts
  privacy_version: (v) => v.length >= 2 && v.length <= 40,
  promo_style: (v) => validStyle(v),
};
// promotion card look (0018): every key optional, unknown keys refused
function validStyle(v: string): boolean {
  let o: any; try { o = JSON.parse(v); } catch { return false; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return false;
  const HEX = /^#[0-9A-Fa-f]{6}$/;
  const ok: Record<string, (x: any) => boolean> = {
    size: (x) => ["kilo", "mega", "giga"].includes(x), ratio: (x) => ["20:13", "1:1", "3:4"].includes(x),
    band: (x) => typeof x === "boolean", band_text: (x) => typeof x === "string" && x.length <= 20,
    color: (x) => HEX.test(x), title_color: (x) => HEX.test(x),
    dates: (x) => ["end", "range", "none"].includes(x), branch: (x) => typeof x === "boolean",
  };
  return Object.keys(o).every((k) => ok[k] && ok[k](o[k]));
}
const PHONE = /^0[689]\d{8}$/;
// LINE coupon reward (2026-11-20): free / gift / others, or a discount: fixed ฿, percentage 1–99, or explicit (was → now)
function validReward(r: any): any {
  const pos = (x: any) => Number.isInteger(x) && x > 0;
  if (!r || typeof r !== "object") return { type: "free" };
  if (["free", "gift", "others"].includes(r.type)) return { type: r.type };
  if (r.type !== "discount" || !r.priceInfo) return null;
  const p = r.priceInfo;
  if (p.type === "fixed" && pos(p.fixedAmount)) return { type: "discount", priceInfo: { type: "fixed", fixedAmount: p.fixedAmount } };
  if (p.type === "percentage" && pos(p.percentage) && p.percentage <= 99) return { type: "discount", priceInfo: { type: "percentage", percentage: p.percentage } };
  if (p.type === "explicit" && pos(p.originalPrice) && pos(p.priceAfterDiscount) && p.priceAfterDiscount < p.originalPrice)
    return { type: "discount", priceInfo: { type: "explicit", originalPrice: p.originalPrice, priceAfterDiscount: p.priceAfterDiscount } };
  return null;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function token(): Promise<string> {
  if (FIXED_TOKEN) return FIXED_TOKEN;
  const r = await fetch("https://api.line.me/oauth2/v3/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: CHANNEL_ID, client_secret: CHANNEL_SECRET }),
  });
  if (!r.ok) throw new Error(`token ${r.status} ${await r.text()}`);
  return (await r.json()).access_token;
}
async function line(tok: string, path: string, body?: unknown) {
  const r = await fetch("https://api.line.me/v2/bot" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${text}`);
  return text ? JSON.parse(text) : {};
}
async function quota(tok: string) {
  const [q, c] = await Promise.all([line(tok, "/message/quota"), line(tok, "/message/quota/consumption")]);
  return { type: q.type, limit: q.type === "limited" ? Number(q.value) : null, used: Number(c.totalUsage ?? 0) };
}
async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const bad = (msg: string, status = 400) => Response.json({ ok: false, error: msg }, { status });
const badField = (field: string, msg: string) => Response.json({ ok: false, error: msg, field }, { status: 400 });
const log = (actor: string, op: string, detail: unknown) =>
  sql`insert into crm.admin_log (actor, op, detail) values (${actor}, ${op}, ${sql.json(detail as any)})`;

// ---------- coupon rules (0025): templates, criteria rules, hand-picked groups ----------
const CATS = ["main", "set", "side", "topping", "dessert", "beverage"];
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const LINE_ID = /^U[0-9a-f]{32}$/;
const ints = (v: any): number[] => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(Number.isInteger))];
const pgArr = (a: (number | string)[]) => "{" + a.join(",") + "}";   // values are validated ints / CATS words only
class Rollback extends Error {}

async function rulesData() {
  const today = sql`(now() at time zone 'Asia/Bangkok')::date`;
  const templates = await sql`select t.id::int id, t.title, t.detail, t.start_after_days, t.valid_days, t.ers_hint, t.active, t.giftable, to_char(t.issue_until, 'YYYY-MM-DD') issue_until, to_char(t.issue_from, 'YYYY-MM-DD') issue_from, to_char(t.use_until, 'YYYY-MM-DD') use_until, t.ers_series_id, t.use_codes, t.ers_snapshot, t.combinable, t.on_signup, t.signup_branch_ids,
      to_char(t.use_from, 'HH24:MI') use_from, to_char(t.use_to, 'HH24:MI') use_to, coalesce(t.use_days, '{}')::int[] use_days,
      count(c.id)::int issued, count(c.redeemed_at)::int used,
      count(c.id) filter (where c.redeemed_at is null and c.valid_to < ${today})::int expired,
      count(c.id) filter (where c.redeemed_at is null and c.valid_to >= ${today} and cc.code is null)::int held
    from crm.coupon_templates t left join crm.coupons c on c.template_id = t.id
    left join crm.coupon_codes cc on cc.coupon_id = c.id
    group by t.id order by t.active desc, t.id desc`;
  const rules = await sql`select r.id::int id, r.name, r.template_id::int template_id, r.group_id::int group_id,
      coalesce(r.branch_ids, '{}') branch_ids, coalesce(r.days, '{}') days,
      to_char(r.t_from, 'HH24:MI') t_from, to_char(r.t_to, 'HH24:MI') t_to, coalesce(r.categories, '{}') categories, coalesce(r.item_ids, '{}')::int[] item_ids,
      r.min_spend::float min_spend, r.multi, r.require_clean,
      r.active, to_char(r.armed_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') armed_at, to_char(r.ends_on, 'YYYY-MM-DD') ends_on,
      count(c.id)::int issued, count(c.redeemed_at)::int used, count(distinct c.line_user_id)::int members
    from crm.coupon_rules r left join crm.coupons c on c.rule_id = r.id
    group by r.id order by r.active desc, r.id desc`;
  const groups = await sql`select g.id::int id, g.name,
      coalesce(json_agg(json_build_object('id', m.line_user_id, 'name', coalesce(m.full_name, m.display_name), 'phone', m.phone)
        order by coalesce(m.full_name, m.display_name)) filter (where m.line_user_id is not null), '[]') members
    from crm.member_groups g left join crm.member_group_members gm on gm.group_id = g.id
    left join crm.line_members m on m.line_user_id = gm.line_user_id
    group by g.id order by g.name`;
  const line_members = await sql`select line_user_id id, coalesce(full_name, display_name) name, phone from crm.line_members
    where phone is not null and blocked_at is null order by coalesce(full_name, display_name)`;
  const branches = await sql`select branch_id, name, coalesce(short, left(name, 2)) short from crm.branches
    where active order by coalesce(short_sort, 100 + sort)`;
  const menu = await sql`select item_id::int item_id, item_code, name, category from crm.pos_menu order by item_code nulls last, item_id`;
  // 0035 coupon codes
  const ers_series = await sql`select s.series_id, s.name, s.code, s.active, s.inside, to_char(s.start_date, 'YYYY-MM-DD') start_date,
      to_char(s.expire_date, 'YYYY-MM-DD') expire_date, s.expire_at, s.branch_ids, s.coupon_type, s.is_percent,
      s.discount_percent::float discount_percent, s.discount_amount::float discount_amount, s.cash_amount::float cash_amount,
      (select count(*)::int from crm.ers_coupon_cards e where e.series_id = s.series_id) cards,
      (select count(*) filter (where e.active and not e.used)::int from crm.ers_coupon_cards e where e.series_id = s.series_id) cards_live,
      (select count(*) filter (where e.used)::int from crm.ers_coupon_cards e where e.series_id = s.series_id) cards_used,
      s.expire_type, (select to_char(max(e.expire_date), 'YYYY-MM-DD') from crm.ers_coupon_cards e where e.series_id = s.series_id) card_expire, s.allow_promo,
      to_char(s.synced_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') synced from crm.ers_coupon_series s order by s.series_id desc`;
  // 'stale' (0047) = pressed in LINE over 90 min ago and ERS still has no use for it: the two sides do not match
  const code_counts = await sql`select template_id::int template_id,
      case when state = 'shown' and shown_at < now() - interval '90 minutes' then 'stale' else state end state, count(*)::int n
      from crm.coupon_code_state where template_id is not null group by 1, 2`;
  const not_ours = await sql`select t.id::int template_id, count(*) filter (where e.used)::int n, count(*)::int total
      from crm.coupon_templates t join crm.ers_coupon_cards e on e.series_id = t.ers_series_id
      where not exists (select 1 from crm.coupon_codes c where c.code = e.number) group by 1`;
  const batches = await sql`select b.id::int id, b.template_id::int template_id, b.n, b.actor,
      to_char(b.created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at,
      to_char(b.cancelled_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') cancelled_at, b.cancelled_by,
      count(s.code)::int codes, count(*) filter (where s.matched)::int matched,
      count(*) filter (where s.state = 'pending')::int missing, count(*) filter (where s.state = 'wrong_series')::int wrong,
      count(*) filter (where s.state = 'off')::int off, count(*) filter (where s.state = 'ready')::int ready,
      count(*) filter (where s.shown_at is not null)::int shown, count(*) filter (where s.state = 'used')::int used,
      count(*) filter (where s.matched and s.ers_used)::int ers_used,
      count(*) filter (where s.state = 'shown' and s.shown_at < now() - interval '90 minutes')::int stale,
      count(*) filter (where s.state = 'fraud')::int fraud, count(*) filter (where s.state = 'cancelled')::int cancelled,
      count(*) filter (where s.state = 'cancelled' and s.matched and s.ers_active and not s.ers_used)::int cancelled_live
    from crm.code_batches b left join crm.coupon_code_state s on s.batch_id = b.id
    group by b.id order by b.id desc limit 200`;
  const [chk] = await sql`select to_char(max(synced_at) at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at from crm.ers_coupon_series`;
  const [lw] = await sql`select value from crm.settings where key = 'code_low_warn'`;
  return { templates, rules, groups, line_members, branches, menu, ers_series, code_counts, not_ours, batches,
    code_low_warn: Number(lw?.value ?? 50), ers_checked: chk?.at ?? null };
}

// validate a rule from the page; returns { res } (an error Response) or { r } (clean values)
async function parseRule(f: any): Promise<{ res?: Response; r?: any }> {
  const name = String(f.name ?? "").trim();
  if (name.length < 2 || name.length > 60) return { res: badField("name", "ชื่อกติกา 2–60 ตัวอักษร") };
  const template_id = Number(f.template_id);
  const [tp] = Number.isInteger(template_id) ? await sql`select 1 from crm.coupon_templates where id = ${template_id}` : [];
  if (!tp) return { res: badField("template_id", "เลือกคูปอง") };
  const group_id = f.group_id == null || f.group_id === "" ? null : Number(f.group_id);
  if (group_id !== null) {
    const [g] = Number.isInteger(group_id) ? await sql`select 1 from crm.member_groups where id = ${group_id}` : [];
    if (!g) return { res: badField("group_id", "ไม่พบกลุ่ม") };
  }
  const branch_ids = ints(f.branch_ids);
  if (branch_ids.length) {
    const [{ n }] = await sql`select count(*)::int n from crm.branches where branch_id = any(${pgArr(branch_ids)}::int[]) and active`;
    if (n !== branch_ids.length) return { res: badField("branch_ids", "มีสาขาที่ไม่ถูกต้อง") };
  }
  const days = ints(f.days).filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  const t_from = f.t_from ? String(f.t_from) : null, t_to = f.t_to ? String(f.t_to) : null;
  if ((t_from === null) !== (t_to === null)) return { res: badField("t_from", "ใส่เวลาเริ่มและเวลาสิ้นสุด") };
  if (t_from && (!HM.test(t_from) || !HM.test(t_to!) || t_from >= t_to!)) return { res: badField("t_from", "เวลาไม่ถูกต้อง (เริ่มต้องก่อนสิ้นสุด)") };
  const categories = [...new Set((Array.isArray(f.categories) ? f.categories : []).map(String))].filter((c) => CATS.includes(c));
  // 0026: condition types = product (categories) and/or bill amount (min_spend); multi = more than one coupon per bill
  const min_spend = f.min_spend == null || f.min_spend === "" ? null : Number(f.min_spend);
  if (min_spend !== null && (!Number.isFinite(min_spend) || min_spend <= 0 || min_spend > 100000)) return { res: badField("min_spend", "ยอดบิลไม่ถูกต้อง") };
  if (!categories.length && min_spend === null) return { res: badField("categories", "เลือกสินค้าอย่างน้อย 1 หมวด หรือใส่ยอดบิล") };
  if (categories.length && min_spend !== null) return { res: badField("min_spend", "เลือกได้อย่างเดียว: สินค้า หรือ ยอดบิล") };
  const multi = f.multi !== false;
  const require_clean = f.require_clean !== false;   // 0027: off = bills with a promotion / discount / points can earn too
  const item_ids = ints(f.item_ids);
  if (item_ids.length) {
    const [{ n }] = await sql`select count(*)::int n from crm.pos_menu
        where item_id = any(${pgArr(item_ids)}::bigint[]) and category = any(${pgArr(categories)}::text[])`;
    if (n !== item_ids.length) return { res: badField("item_ids", "มีเมนูที่ไม่อยู่ในหมวดที่เลือก") };
  }
  const ends_on = f.ends_on ? String(f.ends_on) : null;
  if (ends_on && !DAY.test(ends_on)) return { res: badField("ends_on", "วันสิ้นสุดไม่ถูกต้อง") };
  return { r: { name, template_id, group_id, branch_ids, days, t_from, t_to, categories, item_ids, ends_on, min_spend, multi, require_clean } };
}
async function insertRule(q: any, r: any): Promise<number> {
  const [{ id }] = await q`insert into crm.coupon_rules (name, template_id, group_id, branch_ids, days, t_from, t_to, categories, item_ids, ends_on, min_spend, multi, require_clean)
      values (${r.name}, ${r.template_id}, ${r.group_id}, ${pgArr(r.branch_ids)}::int[], ${pgArr(r.days)}::int[],
              ${r.t_from}::time, ${r.t_to}::time, ${pgArr(r.categories)}::text[], ${pgArr(r.item_ids)}::bigint[], ${r.ends_on}::date, ${r.min_spend}, ${r.multi}, ${r.require_clean})
      returning id`;
  return Number(id);
}

// ---------- audience -> LINE user ids ----------
async function audienceIds(aud: string): Promise<string[]> {
  let rows;
  if (aud === "friends") rows = await sql`select line_user_id from crm.line_members where blocked_at is null`;
  else if (aud === "members") rows = await sql`select line_user_id from crm.line_members where blocked_at is null and phone is not null`;
  else if (/^branch:\d+$/.test(aud)) rows = await sql`select line_user_id from crm.line_members
      where blocked_at is null and phone is not null and branch_id = ${Number(aud.slice(7))}`;
  else if (/^user:U[0-9a-f]{32}$/.test(aud)) rows = await sql`select line_user_id from crm.line_members
      where blocked_at is null and line_user_id = ${aud.slice(5)}`;
  else if (/^group:\d+$/.test(aud)) {   // v32 (0045): a saved group — live ones are re-matched first; the hold-out share is left out
    const gid = Number(aud.slice(6));
    await sql`select crm.group_refresh(${gid})`;
    rows = await sql`select line_user_id from crm.group_split(${gid}) where not held`;
  }
  else throw new Error("unknown audience");
  return rows.map((r) => r.line_user_id as string);
}

// ---------- reads ----------
// v36 (Point 2026-12-08, 0048): Overview sign-up check. Every event is judged ON ITS OWN DAY (locked, never "as of now"):
//   g1 LINE + ERS      LINE sign-up whose ERS record was created the same day            (correct)
//   g2 ERS only        ERS record created with no LINE sign-up that day or before       (staff skipped LINE; `later` = signed up afterwards)
//   g3 LINE only       LINE sign-up with no ERS record that day or before               (neutral: e.g. a friend at the table)
//   g4 old ERS → LINE  LINE sign-up whose ERS record is older                           (old base converted)
//   g5 old, not asked  member with an older ERS record paid that day, not on LINE by then (counts against the bill's branch)
//   vok                same, but already on LINE by that day                            (denominator for the conversion %)
//   g6 other branch    LINE member paid at a branch that is not the sign-up branch
// Branch: g1/g3/g4 = LINE sign-up branch, g2 = ERS branch, g5/vok/g6 = bill branch. {date} = one day (default today);
// {cum:true} = from the first LINE sign-up to that date, one row per person per group and branch. Phones leave as last 4 digits.
async function signupCheck(f: any) {
  const [t] = await sql`select to_char((now() at time zone 'Asia/Bangkok')::date, 'YYYY-MM-DD') d,
      (select to_char(least((select min(created_at)::date from crm.ers_customers),
        (select min(linked_at at time zone 'Asia/Bangkok')::date from crm.line_members where phone is not null)), 'YYYY-MM-DD')) start`;   // v41: all time = since the first ERS member
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(f?.date ?? "")) ? String(f.date) : t.d;
  // v38: {from} = first day of a chosen range (ignored with cum); pid = one number per person inside this answer (for totals)
  const fromIn = /^\d{4}-\d{2}-\d{2}$/.test(String(f?.from ?? "")) && String(f.from) <= d ? String(f.from) : d;
  const cum = f?.cum === true, from = cum ? (t.start ?? d) : fromIn, many = from !== d;
  const branches = await sql`select branch_id, name, coalesce(short, left(name, 2)) short from crm.branches where active order by coalesce(short_sort, 100 + sort)`;
  const [fr] = await sql`select count(*) filter (where (added_at at time zone 'Asia/Bangkok')::date between ${from}::date and ${d}::date)::int added,
      count(*) filter (where (added_at at time zone 'Asia/Bangkok')::date between ${from}::date and ${d}::date and phone is null and blocked_at is null)::int added_unreg
    from crm.line_members`;
  const rows = await sql`
    with p as (select ${from}::date f, ${d}::date t),
    lm as (select phone, branch_id, (linked_at at time zone 'Asia/Bangkok') lk from crm.line_members where phone is not null and linked_at is not null),
    ec as (select phone, branch_id, created_at from crm.ers_customers),
    le as (select case when e.created_at::date = l.lk::date then 'g1' when e.created_at::date < l.lk::date then 'g4' else 'g3' end g,
             l.branch_id, l.phone, l.lk at, null::boolean later, null::int from_branch
           from lm l left join ec e using (phone), p where l.lk::date between p.f and p.t),
    ee as (select 'g2' g, e.branch_id, e.phone, e.created_at at, (l.lk is not null) later, null::int from_branch
           from ec e left join lm l using (phone), p
           where e.created_at::date between p.f and p.t and (l.lk is null or l.lk::date > e.created_at::date)),
    vv as (select m.branch_id, m.phone, m.d, m.at from crm.member_days m, p where m.d between p.f and p.t),
    -- v39 block B "using": every member visit (phone x branch x day) by LINE status on that day; isnew = ERS record made that day
    ve as (select case when l.lk::date < v.d then 'on' when l.lk::date = v.d then 'reg' else 'no' end g, v.branch_id, v.phone, v.at,
             (e.created_at::date = v.d) later, null::int from_branch, v.d
           from vv v left join ec e using (phone) left join lm l using (phone)),
    vx as (select 'g6' g, v.branch_id, v.phone, v.at, null::boolean later, l.branch_id from_branch, v.d
           from vv v join lm l using (phone) where l.lk::date <= v.d and l.branch_id is not null and l.branch_id <> v.branch_id),
    u as (select *, null::date d from le union all select *, null::date d from ee union all select * from ve union all select * from vx)
    select g, branch_id, right(phone, 4) p4, dense_rank() over (order by phone)::int pid, to_char(at, ${many ? "DD/MM HH24:MI" : "HH24:MI"}) at, later, from_branch from (
      select distinct on (g, branch_id, phone, d) g, branch_id, phone, at, later, from_branch from u order by g, branch_id, phone, d, at desc) x
    order by g, at`;
  const [rng] = await sql`select (select to_char(min(d), 'YYYY-MM-DD') from crm.member_days) bills_from,
      (select to_char(max(synced_at) at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') from crm.ers_customers) ers_at`;
  return { date: d, today: t.d, from, cum, branches, friends: fr, rows, bills_from: rng?.bills_from ?? null, ers_at: rng?.ers_at ?? null };
}

async function overview() {
  const [s] = await sql`select value from crm.settings where key = 'menu_action_card'`;
  const [p] = await sql`select value from crm.settings where key = 'menu_action_promotions'`;
  const cardId = s?.value ?? "-", promoId = p?.value ?? "-";
  const [k] = await sql`
    with m as (select * from crm.line_members),
         minr as (select coalesce(min(points), 0) mp from crm.pos_rewards)
    select
      count(*) filter (where blocked_at is null)                                   friends,
      count(*) filter (where blocked_at is not null)                               blocked,
      count(*) filter (where phone is not null and blocked_at is null)             members,
      count(*) filter (where phone is not null and consent_at is not null)         consented,
      count(*) filter (where phone is not null and exists (select 1 from crm.pos_points x where x.phone = m.phone))  in_ers,
      count(*) filter (where phone is not null and exists (select 1 from crm.pos_points x where x.phone = m.phone and x.points > 0)) with_points,
      count(*) filter (where phone is not null and exists (select 1 from crm.pos_points x, minr where x.phone = m.phone and minr.mp > 0 and x.points >= minr.mp)) reward_ready,
      count(*) filter (where phone is not null and exists (select 1 from crm.pos_points x where x.phone = m.phone and x.last_bill_at >= now() - interval '30 days')) active30,
      count(*) filter (where linked_at >= now() - interval '7 days')               new7,
      -- v40 funnel "friend to regular": everyone who ever added the account, then what happened SINCE they joined
      count(*)                                                                      f_added,
      count(*) filter (where phone is not null)                                    f_signed,
      count(*) filter (where phone is not null and exists (select 1 from crm.ers_customers e where e.phone = m.phone)) f_ers,
      count(*) filter (where phone is not null and (select count(*) from crm.member_days v where v.phone = m.phone
        and v.d >= (m.linked_at at time zone 'Asia/Bangkok')::date) >= 1)        f_paid,
      count(*) filter (where phone is not null and (select count(distinct v.d) from crm.member_days v where v.phone = m.phone
        and v.d >= (m.linked_at at time zone 'Asia/Bangkok')::date) >= 2)        f_back,
      count(*) filter (where phone is not null and exists (select 1 from crm.pos_points x where x.phone = m.phone
        and (x.last_redeem_at at time zone 'Asia/Bangkok')::date >= (m.linked_at at time zone 'Asia/Bangkok')::date)) f_redeem,
      (select count(*) from crm.pos_points)                                          ers_phones,
      (select max(synced_at) from crm.pos_points)                                    points_synced
    from m`;
  const daily = await sql`
    with d as (select generate_series((now() at time zone 'Asia/Bangkok')::date - 29, (now() at time zone 'Asia/Bangkok')::date, '1 day')::date d)
    select to_char(d.d, 'YYYY-MM-DD') d,
      (select count(*) from crm.line_members where (added_at at time zone 'Asia/Bangkok')::date = d.d)::int follows,
      (select count(*) from crm.line_members where (linked_at at time zone 'Asia/Bangkok')::date = d.d)::int signups,
      (select count(*) from crm.coupons where (redeemed_at at time zone 'Asia/Bangkok')::date = d.d)::int redeemed
    from d order by d.d`;
  const byBranch = await sql`
    select coalesce(b.name, 'ไม่ระบุ') name, count(*)::int members,
           count(*) filter (where exists (select 1 from crm.pos_points x where x.phone = m.phone))::int in_ers
    from crm.line_members m left join crm.branches b on b.branch_id = m.branch_id
    where m.phone is not null and m.blocked_at is null group by 1 order by 2 desc`;
  const bySource = await sql`
    select coalesce(signup_source, 'chat') source, count(*)::int n from crm.line_members
    where phone is not null group by 1 order by 2 desc`;
  const [cp] = await sql`
    select count(*)::int issued,
      count(*) filter (where redeemed_at is not null)::int used,
      count(*) filter (where redeemed_at is null and valid_to < (now() at time zone 'Asia/Bangkok')::date)::int expired,
      count(*) filter (where redeemed_at is null and valid_to >= (now() at time zone 'Asia/Bangkok')::date)::int open
    from crm.coupons where kind = 'signup'`;
  const [taps] = await sql`
    select count(*) filter (where payload->'postback'->>'data' like ${"%actionId=" + cardId + "%"}
                              or payload->'postback'->>'data' = 'action=card')::int members_btn,
           count(*) filter (where payload->'postback'->>'data' like ${"%actionId=" + promoId + "%"}
                              or payload->'postback'->>'data' in ('action=promotions', 'action=coupons'))::int promotions_btn,
           count(*) filter (where payload->'postback'->>'data' like 'action=redeem_ok%')::int staff_redeems,
           count(*) filter (where event_type = 'follow')::int follows,
           count(*) filter (where event_type = 'unfollow')::int unfollows,
           count(*) filter (where event_type = 'message')::int messages
    from raw.line_events where event_ts >= now() - interval '30 days'`;
  const [form] = await sql`
    select count(*)::int links, count(*) filter (where used_at is not null)::int done
    from crm.signup_tokens where created_at >= now() - interval '30 days'`;
  const pts = await sql`
    select case when x.points = 0 then '0' when x.points < 10 then '1-9' when x.points < 20 then '10-19'
                when x.points < 50 then '20-49' else '50+' end b, count(*)::int n
    from crm.line_members m join crm.pos_points x using (phone) where m.blocked_at is null group by 1`;
  const sends = await sql`select id, to_char(at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at, actor, title,
      audience, recipients, error, reward, usage_condition, max_use from crm.coupon_sends order by id desc limit 10`;
  let q = null;
  try { q = await quota(await token()); } catch (_) { q = null; }
  return { kpi: k, daily, byBranch, bySource, coupons: cp, taps, form, points: pts, sends, quota: q };
}

// Point 2026-11-20: every form field + ERS visit stats (crm.pos_member_stats / pos_promo_uses, pushed with the points).
// scope 'line' = LINE friends / members (default); 'ers' = every phone ERS knows (points or in-store bills), LINE row if any.
async function members(f: any) {
  const q = String(f.q ?? "").trim();
  const like = "%" + q.replace(/[%_\\]/g, "") + "%";
  const ers = f.scope === "ers", all = f.scope === "all";
  const base = all
    ? sql`select m.phone, m.line_user_id from crm.line_members m
          union all
          select e.phone, null from (select phone from crm.pos_points union select phone from crm.pos_member_stats) e
          where not exists (select 1 from crm.line_members m where m.phone = e.phone)`
    : ers
    ? sql`select e.phone, m.line_user_id from (select phone from crm.pos_points union select phone from crm.pos_member_stats) e
          left join crm.line_members m on m.phone = e.phone`
    : sql`select m.phone, m.line_user_id from crm.line_members m`;
  const rows = await sql`
    with base as (${base})
    select coalesce(m.line_user_id, 'tel:' || bs.phone) id, m.line_user_id is not null on_line, m.display_name, m.full_name, bs.phone,
      to_char(m.birthday, 'YYYY-MM-DD') birthday,
      b.name branch, to_char(m.added_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') added,
      to_char(m.linked_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') linked, m.consent_at is not null consent, m.consent_version,
      coalesce(m.signup_source, case when m.phone is not null then 'chat' end) source, m.blocked_at is not null blocked,
      x.points, to_char(x.last_bill_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') last_bill, lb.name last_branch,
      s.visits, s.days, to_char(s.first_visit, 'YYYY-MM-DD') first_visit, to_char(s.last_visit, 'YYYY-MM-DD') last_visit,
      s.bowls::float bowls, s.spend_thb::float spend, s.addon_units::float addon, s.drink_units::float drinks, s.weekend_visits, s.slots, s.branch_visits,
      s.pax::float pax, s.med_bowls::float med_bowls, s.med_pax::float med_pax, s.dine_visits,
      (select json_agg(json_build_object('kind', c.kind, 'title', c.title, 'from', c.valid_from, 'to', c.valid_to,
               'issued', to_char(c.issued_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD'),
               'used', to_char(c.redeemed_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI'),
               'gift_from', (select coalesce(gm.full_name, gm.display_name, '') || ' · ' || coalesce(gm.phone, '')
                             from crm.line_members gm where gm.line_user_id = c.gifted_from)) order by c.id)
         from crm.coupons c where c.line_user_id = m.line_user_id) coupons,
      (select json_agg(json_build_object('at', to_char(g.at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI'), 'title', g.title, 'n', g.n,
               'to', coalesce(gt.full_name, gt.display_name, '') || ' · ' || coalesce(gt.phone, '')) order by g.at desc)
         from crm.coupon_gifts g left join crm.line_members gt on gt.line_user_id = g.to_user
        where g.from_user = m.line_user_id) gifts_out,
      (select json_agg(json_build_object('at', to_char(u.sold_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI'),
               'branch', pb.name, 'promo', coalesce(u.promo_name, '#' || u.promo_id), 'items', u.items) order by u.sold_at desc)
         from crm.pos_promo_uses u left join crm.branches pb on pb.branch_id = u.branch_id where u.phone = bs.phone) promos,
      exists (select 1 from crm.test_points t where t.phone = bs.phone and t.expires_at > now()) test_points
    from base bs
    left join crm.line_members m on m.line_user_id = bs.line_user_id
    left join crm.branches b on b.branch_id = m.branch_id
    left join crm.pos_points x on x.phone = bs.phone
    left join crm.branches lb on lb.branch_id = x.last_branch_id
    left join crm.pos_member_stats s on s.phone = bs.phone
    where ${q} = '' or bs.phone like ${like} or m.full_name ilike ${like} or m.display_name ilike ${like}
    order by ${ers || all ? sql`s.visits desc nulls last, x.last_bill_at desc nulls last, m.linked_at desc nulls last, m.added_at desc` : sql`m.linked_at desc nulls last, m.added_at desc`}
    limit ${all ? 5000 : ers ? 1000 : 500}`;
  const [st] = await sql`select to_char(max(synced_at) at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') synced,
      to_char(min(first_visit), 'YYYY-MM-DD') since from crm.pos_member_stats`;
  // column heads for visits per branch (0021: initials G, Si, O, SS, AS, R9 in Point's order)
  const branches = await sql`select branch_id, name, coalesce(short, left(name, 2)) short from crm.branches
      where active order by coalesce(short_sort, 100 + sort)`;
  const [mr] = await sql`select coalesce(min(points), 0)::float p from crm.pos_rewards`;
  return { rows, branches, scope: all ? "all" : ers ? "ers" : "line", min_reward: mr?.p ?? 0, stats_synced: st?.synced ?? null, stats_since: st?.since ?? null };
}

async function config() {
  const st = await sql`select key, value, to_char(updated_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') updated
                       from crm.settings where key = any(${Object.keys(EDITABLE)}) order by key`;
  const [form] = await sql`select value from crm.settings where key = 'signup_form_url'`;
  const promos = await sql`select id, title, body, image_url, to_char(valid_from, 'YYYY-MM-DD') valid_from,
      to_char(valid_to, 'YYYY-MM-DD') valid_to, coalesce(branch_ids, '{}') branch_ids, sort, active, button_label, button_url, ers_promo_id, ers_snapshot,
      coalesce(use_days, '{}') use_days, to_char(use_from, 'HH24:MI') use_from, to_char(use_to, 'HH24:MI') use_to from crm.promotions order by active desc, sort, valid_to desc`;
  const rewards = await sql`select r.item_code, r.ers_name, r.points, d.display_name, coalesce(d.hidden, false) hidden
      from crm.pos_rewards r left join crm.reward_display d using (item_code) order by r.points, r.item_code`;
  const branches = await sql`select branch_id, name, active, coalesce(short, left(name, 2)) short from crm.branches order by sort`;
  const tests = await sql`select phone, points, note, to_char(expires_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') expires
      from crm.test_points where expires_at > now() order by phone`;
  const log = await sql`select to_char(at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at, actor, op, detail
      from crm.admin_log order by id desc limit 30`;
  // v24: ERS promotions as the Mac push last saw them (crm.settings 'ers_config'.promos, every ~30 min) for the
  // Promotions tab "อยู่ใน ERS ตอนนี้" list
  const [ec] = await sql`select value, to_char(updated_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at from crm.settings where key = 'ers_config'`;
  let ers_promos: any[] = [], ers_rewards: any[] = [];
  try { const j = ec?.value ? JSON.parse(ec.value) : {}; ers_promos = j.promos || []; ers_rewards = j.rewards_all || []; } catch { ers_promos = []; }
  // v28 (0042): the sign-up gift = the coupon marked on_signup (shown in Settings; edited in Coupon rules)
  const [signup_coupon] = await sql`select id::int id, title, active, start_after_days, valid_days, to_char(use_until, 'YYYY-MM-DD') use_until
      from crm.coupon_templates where on_signup order by id limit 1`;
  return { settings: st, form_url: form?.value ?? null, promos, rewards, branches, tests, log, ers_promos, ers_promos_at: ec?.at ?? null,
    ers_rewards, signup_coupon: signup_coupon ?? null };
}

// ---------- ตั้งค่า POS checklist (v16) ----------
async function posSetup() {
  const rows = await sql`select key, value, to_char(updated_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at
      from crm.settings where key in ('ers_config', 'pos_manual', 'signup_reward', 'reward_text', 'points_expiry_note')`;
  const g = (k: string) => rows.find((r) => r.key === k);
  const parse = (v: any) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  const templates = await sql`select t.id::int id, t.title, t.active, to_char(t.use_from, 'HH24:MI') use_from,
      (select count(*)::int from crm.coupon_rules r where r.template_id = t.id and r.active) live_rules,
      (select count(*)::int from crm.coupon_rules r where r.template_id = t.id) rules
    from crm.coupon_templates t order by t.id`;
  const [promos] = await sql`select count(*) filter (where active and (now() at time zone 'Asia/Bangkok')::date between valid_from and valid_to)::int live,
      count(*)::int total from crm.promotions`;
  const [line] = await sql`select count(*) filter (where phone is not null and blocked_at is null)::int members,
      count(*) filter (where blocked_at is null)::int friends from crm.line_members`;
  const [ps] = await sql`select value from crm.settings where key = 'menu_action_promotions'`;
  const [tap] = await sql`select to_char(max(event_ts) at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at from raw.line_events
      where event_type = 'postback' and payload->'postback'->>'data' like ${"%actionId=" + (ps?.value ?? "-") + "%"}`;
  // v28 (0042): sign-up gift = the on_signup coupon (on = coupon switched on)
  const [sg] = await sql`select title, active from crm.coupon_templates where on_signup order by id limit 1`;
  // v31 (Point 2026-12-01): LINE coupons sent and still usable -> the Final rules offer board (no audience: it holds LINE ids)
  const sends = await sql`select id::int id, title, recipients, usage_condition, reward,
      to_char(valid_from at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') valid_from, to_char(valid_to at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') valid_to
    from crm.coupon_sends where error is null and valid_to >= now() order by id desc limit 30`;
  return { ers: parse(g("ers_config")?.value), ers_at: g("ers_config")?.at ?? null, manual: parse(g("pos_manual")?.value) ?? {},
    signup_reward: sg ? (sg.active ? "on" : "off") : "off", reward_text: sg?.title ?? null,
    expiry_note: g("points_expiry_note")?.value ?? null, templates, promos, line, promo_tap: tap?.at ?? null, sends };
}

// ---------- writes ----------
async function write(op: string, f: any, actor: string) {
  if (op === "template_save") {
    const title = String(f.title ?? "").trim(), detail = String(f.detail ?? "").trim() || null;
    const hint = String(f.ers_hint ?? "").trim() || null, active = f.active === true;
    const sa = Number(f.start_after_days), vd = Number(f.valid_days);
    if (title.length < 2 || title.length > 40) return badField("title", "ชื่อคูปอง 2–40 ตัวอักษร");
    if (detail && detail.length > 100) return badField("detail", "รายละเอียดยาวเกิน 100 ตัวอักษร");
    if (!Number.isInteger(sa) || sa < 0 || sa > 30) return badField("start_after_days", "เริ่มใช้ได้หลังบิล 0–30 วัน");
    if (!Number.isInteger(vd) || vd < 1 || vd > 90) return badField("valid_days", "ใช้ได้ 1–90 วัน");
    if (hint && hint.length > 60) return badField("ers_hint", "ข้อความ ERS ยาวเกิน 60 ตัวอักษร");
    const win = "use_days" in f;   // the use window is sent by the edit form only
    const uf = f.use_from ? String(f.use_from) : null, ut = f.use_to ? String(f.use_to) : null;
    if (win && uf && !HM.test(uf)) return badField("use_from", "เวลาเริ่มใช้ไม่ถูกต้อง");
    if (win && ut && !HM.test(ut)) return badField("use_to", "เวลาสิ้นสุดไม่ถูกต้อง");
    if (win && uf && ut && uf >= ut) return badField("use_to", "เวลาสิ้นสุดต้องหลังเวลาเริ่ม");
    const udRaw = ints(f.use_days).filter((x) => x >= 1 && x <= 7);
    const ud = win && udRaw.length && udRaw.length < 7 ? pgArr(udRaw.sort()) : null;
    let id = f.id ? Number(f.id) : null;
    const gifts = "giftable" in f ? f.giftable === true : null;   // 0032: only the edit form sends it
    const hasIu = "issue_until" in f, iu = f.issue_until ? String(f.issue_until) : null;   // 0033: edit form only
    if (iu && !DAY.test(iu)) return badField("issue_until", "วันที่ไม่ถูกต้อง");
    const hasIf = "issue_from" in f, isf = f.issue_from ? String(f.issue_from) : null;   // 0034: edit form only
    const hasUu = "use_until" in f, uu = f.use_until ? String(f.use_until) : null;
    if (isf && !DAY.test(isf)) return badField("issue_from", "วันที่ไม่ถูกต้อง");
    if (uu && !DAY.test(uu)) return badField("use_until", "วันที่ไม่ถูกต้อง");
    if (isf && iu && isf > iu) return badField("issue_until", "วันสิ้นสุดรับต้องไม่ก่อนวันเริ่มรับ");
    if (uu && isf && uu < isf) return badField("use_until", "วันหมดอายุต้องไม่ก่อนวันเริ่มรับ");
    if (uu && iu && uu < iu) return badField("use_until", "วันหมดอายุต้องไม่ก่อนวันสิ้นสุดรับ");
    const hasCodes = "use_codes" in f, useCodes = f.use_codes === true;   // 0035: edit form only
    const ser = f.ers_series_id == null || f.ers_series_id === "" ? null : Number(f.ers_series_id);
    if (hasCodes && ser !== null) {
      const [x] = Number.isInteger(ser) ? await sql`select 1 from crm.ers_coupon_series where series_id = ${ser}` : [];
      if (!x) return badField("ers_series_id", "ไม่พบชุดคูปองนี้ใน ERS");
    }
    if (hasCodes && useCodes && ser === null) return badField("ers_series_id", "เลือกชุดคูปองใน ERS ก่อนเปิดใช้รหัส");
    if (id) {
      if (gifts !== null) await sql`update crm.coupon_templates set giftable = ${gifts} where id = ${id}`;
      if (hasIu) await sql`update crm.coupon_templates set issue_until = ${iu}::date where id = ${id}`;
      if (hasIf) await sql`update crm.coupon_templates set issue_from = ${isf}::date where id = ${id}`;
      if (hasUu) await sql`update crm.coupon_templates set use_until = ${uu}::date where id = ${id}`;
      if (hasCodes) await sql`update crm.coupon_templates set ers_series_id = ${ser}, use_codes = ${useCodes} where id = ${id}`;
      const u = win
        ? await sql`update crm.coupon_templates set title = ${title}, detail = ${detail}, start_after_days = ${sa},
            valid_days = ${vd}, ers_hint = ${hint}, active = ${active}, use_from = ${uf}::time, use_to = ${ut}::time,
            use_days = ${ud}::smallint[], updated_at = now() where id = ${id} returning id`
        : await sql`update crm.coupon_templates set title = ${title}, detail = ${detail}, start_after_days = ${sa},
            valid_days = ${vd}, ers_hint = ${hint}, active = ${active}, updated_at = now() where id = ${id} returning id`;
      if (!u.length) return bad("not found", 404);
    } else {
      [{ id }] = await sql`insert into crm.coupon_templates (title, detail, start_after_days, valid_days, ers_hint, active, use_from, use_to, use_days, giftable, issue_until, issue_from, use_until, ers_series_id, use_codes)
          values (${title}, ${detail}, ${sa}, ${vd}, ${hint}, ${active}, ${uf}::time, ${ut}::time, ${ud}::smallint[], ${gifts ?? true}, ${iu}::date, ${isf}::date, ${uu}::date, ${hasCodes ? ser : null}, ${hasCodes && useCodes}) returning id::int id`;
    }
    // v28 (0042): given when a member registers — at most one coupon (edit form only)
    if ("on_signup" in f) {
      if (f.on_signup === true) await sql`update crm.coupon_templates set on_signup = false where on_signup and id <> ${id}`;
      await sql`update crm.coupon_templates set on_signup = ${f.on_signup === true} where id = ${id}`;
    }
    // v33 (0046): sign-up gift only for members who sign up at these branches (empty = everyone; edit form only)
    if ("signup_branch_ids" in f) {
      const sb = [...new Set<number>((Array.isArray(f.signup_branch_ids) ? f.signup_branch_ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))];
      if (sb.length) await sql`update crm.coupon_templates set signup_branch_ids = ${pgArr(sb)}::int[] where id = ${id}`;
      else await sql`update crm.coupon_templates set signup_branch_ids = null where id = ${id}`;
    }
    // v27 (0041): usable with other promotions / coupons (edit form only)
    if ("combinable" in f) await sql`update crm.coupon_templates set combinable = ${f.combinable === true} where id = ${id}`;
    // v26 (0040): the edit form sends the ERS link -> keep a copy of that ERS series as reviewed now (the switch sends none)
    if (hasCodes) await sql`update crm.coupon_templates t set ers_snapshot = (select (to_jsonb(s) - 'synced_at') ||
        jsonb_build_object('card_expire', (select to_char(max(e.expire_date), 'YYYY-MM-DD') from crm.ers_coupon_cards e where e.series_id = s.series_id))
        from crm.ers_coupon_series s where s.series_id = t.ers_series_id) where t.id = ${id}`;
    await log(actor, op, { id, title, detail, start_after_days: sa, valid_days: vd, ers_hint: hint, active,
      ...(win ? { use_from: uf, use_to: ut, use_days: ud } : {}), ...(gifts !== null ? { giftable: gifts } : {}), ...(hasIu ? { issue_until: iu } : {}),
      ...(hasIf ? { issue_from: isf } : {}), ...(hasUu ? { use_until: uu } : {}),
      ...(hasCodes ? { ers_series_id: ser, use_codes: useCodes } : {}), ...("combinable" in f ? { combinable: f.combinable === true } : {}),
      ...("on_signup" in f ? { on_signup: f.on_signup === true } : {}),
      ...("signup_branch_ids" in f ? { signup_branch_ids: f.signup_branch_ids } : {}) });
    return Response.json({ ok: true, id });
  }
  if (op === "code_batch_create") {   // 0035: n new codes for a coupon (never shown anywhere until a staff tap)
    const tid = Number(f.template_id), n = Number(f.n);
    if (!Number.isInteger(n) || n < 1 || n > 2000) return badField("n", "จำนวนรหัส 1–2,000");
    const [t] = Number.isInteger(tid) ? await sql`select t.title, t.ers_series_id, s.code from crm.coupon_templates t
        left join crm.ers_coupon_series s on s.series_id = t.ers_series_id where t.id = ${tid}` : [];
    if (!t) return bad("not found", 404);
    if (t.ers_series_id == null) return badField("ers_series_id", "เลือกชุดคูปองใน ERS ก่อนสร้างรหัส");
    let batchId = 0, made = 0;
    await sql.begin(async (tx) => {
      [{ id: batchId }] = await tx`insert into crm.code_batches (template_id, title, ers_series_id, n, actor)
          values (${tid}, ${t.title}, ${t.ers_series_id}, ${n}, ${actor}) returning id::int id`;
      for (let round = 0; made < n && round < 20; round++) {
        const want = n - made, set = new Set<string>();
        const buf = new Uint32Array(want * 2);
        crypto.getRandomValues(buf);
        for (let i = 0; i < buf.length && set.size < want; i += 2) {   // first digit 1-9, then 7 digits
          set.add(String(1 + (buf[i] % 9)) + String(buf[i + 1] % 10_000_000).padStart(7, "0"));
        }
        const codes = [...set];
        const ins = await tx`insert into crm.coupon_codes (code, template_id, batch_id)
            select x, ${tid}, ${batchId} from unnest(${"{" + codes.join(",") + "}"}::text[]) x
            where not exists (select 1 from crm.ers_coupon_cards e where e.number = x)
            on conflict (code) do nothing returning code`;
        made += ins.length;
      }
      if (made !== n) throw new Error("could not make enough unique codes");
    });
    await log(actor, op, { template_id: tid, title: t.title, batch_id: batchId, n });   // never the codes themselves
    return Response.json({ ok: true, batch_id: batchId, n });
  }
  if (op === "code_batch_file") {     // the Excel file to import into the ERS series
    const bid = Number(f.batch_id);
    // v24: the coupon's CURRENT series (a coupon can be relinked after its batch was made), and its expiry type
    const [b] = Number.isInteger(bid) ? await sql`select b.id, b.title, b.n, s.code series_code, s.name series_name, s.coupon_type,
        s.is_percent, s.discount_percent::float discount_percent, s.discount_amount::float discount_amount, s.cash_amount::float cash_amount, s.expire_at,
        s.expire_type, (select to_char(max(e.expire_date), 'YYYY-MM-DD') from crm.ers_coupon_cards e where e.series_id = s.series_id) card_exp,
        to_char(t.use_until, 'YYYY-MM-DD') use_until
        from crm.code_batches b left join crm.coupon_templates t on t.id = b.template_id
        left join crm.ers_coupon_series s on s.series_id = coalesce(t.ers_series_id, b.ers_series_id) where b.id = ${bid}` : [];
    if (!b) return bad("not found", 404);
    if (!b.series_name) return bad("ไม่พบชุดคูปองนี้ใน ERS (รอซิงก์รอบถัดไป)");
    const typ = ERS_COUPON_TYPE[Number(b.coupon_type)];
    if (!typ) return bad(`ยังไม่รู้ชื่อชนิดคูปอง (CouponType ${b.coupon_type}) ในไฟล์ ERS`);
    // ERS ExpireType 0 = the series has no expiry (its ExpireDate is only the start date): use the codes' own expiry
    // already in that series, else the coupon's use_until; never the placeholder (it would import already-expired codes)
    const exp = b.expire_type === 0 ? (b.card_exp ? b.card_exp + " 23:59:59" : b.use_until ? b.use_until + " 23:59:59" : null) : b.expire_at;
    if (!exp) return bad("ชุดนี้ใน ERS ไม่มีวันหมดอายุ และยังไม่มีรหัสในชุด — ใส่วัน \"ใช้ได้ถึง\" ในคูปองก่อน");
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(exp));
    if (!m) return bad("ชุดคูปองใน ERS ไม่มีวันหมดอายุ");
    // ERS wall clock -> Excel serial (days since 1899-12-30)
    const serial = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 864e5 + 25569;
    const rows = await sql`select code from crm.coupon_codes where batch_id = ${bid} order by code`;
    // the layout of ERS's own CouponCardList.xls (Point 2026-11-26)
    const ws: any = {};
    const H = ["CouponNumber", "ExpireDate", "CouponSeriesName", "CouponType", "IsPercentDiscount", "DiscountPercent", "DiscountAmount", "CashAmount"];
    H.forEach((h, c) => { ws[XLSX.utils.encode_cell({ r: 0, c })] = { t: "s", v: h }; });
    rows.forEach((r, i) => {
      const R = i + 1, cell = (c: number, v: any) => { ws[XLSX.utils.encode_cell({ r: R, c })] = v; };
      cell(0, { t: "s", v: String(r.code), z: "@" });
      cell(1, { t: "n", v: serial, z: "m/d/yy h:mm" });
      cell(2, { t: "s", v: b.series_name });
      cell(3, { t: "s", v: typ });
      cell(4, { t: "b", v: b.is_percent === true });
      cell(5, { t: "n", v: (Number(b.discount_percent) || 0) / 100, z: "0%" });
      cell(6, { t: "s", v: String(Number(b.discount_amount) || 0) });
      cell(7, { t: "s", v: String(Number(b.cash_amount) || 0) });
    });
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: H.length - 1 } });
    ws["!cols"] = [{ wch: 14 }, { wch: 16 }, { wch: 22 }, { wch: 11 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 9 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const safe = (x: string) => String(x ?? "").replace(/[\\/:*?"<>|\s]+/g, "");
    const name = `${safe(b.title)}_${safe(b.series_code ?? "")}_ชุด${b.id}_${rows.length}รหัส.xls`;
    await log(actor, op, { batch_id: bid, n: rows.length });
    return Response.json({ ok: true, name, b64: XLSX.write(wb, { type: "base64", bookType: "biff8" }) });
  }
  if (op === "code_batch_delete") {   // 0037: delete when nothing left our system, else cancel (needs confirm)
    const bid = Number(f.batch_id);
    const [b] = Number.isInteger(bid) ? await sql`select b.id, b.title, b.cancelled_at,
        count(s.code) filter (where s.card_id is not null)::int in_ers, count(s.code) filter (where s.shown_at is not null)::int shown,
        count(s.code) filter (where s.matched and s.ers_active and not s.ers_used and s.shown_at is null)::int live
      from crm.code_batches b left join crm.coupon_code_state s on s.batch_id = b.id where b.id = ${bid} group by b.id` : [];
    if (!b) return bad("not found", 404);
    if (b.in_ers === 0 && b.shown === 0) {
      await sql.begin(async (tx) => {
        await tx`delete from crm.coupon_codes where batch_id = ${bid}`;
        await tx`delete from crm.code_batches where id = ${bid}`;
      });
      await log(actor, op, { batch_id: bid, title: b.title, deleted: true });
      return Response.json({ ok: true, deleted: true });
    }
    if (b.cancelled_at) return bad("ชุดนี้ยกเลิกไปแล้ว");
    if (f.confirm !== true) return Response.json({ ok: false, field: "confirm", in_ers: b.in_ers, shown: b.shown, live: b.live,
      error: `รหัสชุดนี้อยู่ใน ERS แล้ว ${b.in_ers} รหัส` + (b.shown ? ` · แสดงให้ลูกค้าไปแล้ว ${b.shown} รหัส` : "") }, { status: 409 });
    await sql`update crm.code_batches set cancelled_at = now(), cancelled_by = ${actor} where id = ${bid}`;
    await log(actor, op, { batch_id: bid, title: b.title, cancelled: true, in_ers: b.in_ers, shown: b.shown, live: b.live });
    return Response.json({ ok: true, cancelled: true, live: b.live });
  }
  if (op === "code_batch_codes") {    // 0037: every code of one batch with its state (for the match check list)
    const bid = Number(f.batch_id);
    const rows = await sql`select s.code, s.state, s.matched, s.ers_active, s.ers_used,
        to_char(s.shown_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') shown_at,
        to_char(s.used_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') used_at, br.name used_branch, s.used_bill_no
      from crm.coupon_code_state s left join crm.branches br on br.branch_id = s.used_branch_id
      where s.batch_id = ${bid} order by s.matched, s.state, s.code limit 5000`;
    return Response.json({ ok: true, rows });
  }
  if (op === "image_upload") {        // 0036: picture -> public https link (bucket crm-images)
    const type = String(f.type ?? ""), ext = type === "image/png" ? "png" : type === "image/jpeg" ? "jpg" : "";
    if (!ext) return bad("รองรับเฉพาะรูป JPG หรือ PNG");
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(String(f.data ?? "")), (ch) => ch.charCodeAt(0)); } catch { return bad("ไฟล์รูปไม่ถูกต้อง"); }
    if (bytes.length < 100) return bad("ไฟล์รูปไม่ถูกต้อง");
    if (bytes.length > 1048576) return bad("รูปใหญ่เกิน 1 MB");
    const okSig = ext === "png" ? bytes[0] === 0x89 && bytes[1] === 0x50 : bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!okSig) return bad("ไฟล์ไม่ใช่รูป JPG / PNG");
    const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
    const r = await fetch(`${SB_URL}/storage/v1/object/crm-images/${path}`, { method: "POST",
      headers: { Authorization: `Bearer ${SB_SERVICE}`, "Content-Type": type, "x-upsert": "false", "cache-control": "31536000" }, body: bytes });
    if (!r.ok) return bad(`อัปโหลดไม่สำเร็จ (${r.status})`, 502);
    const url = `${SB_URL}/storage/v1/object/public/crm-images/${path}`;
    await log(actor, op, { path, bytes: bytes.length });
    return Response.json({ ok: true, url });
  }
  if (op === "codes_report") {        // codes worth a look for one coupon (newest first)
    const tid = Number(f.template_id);
    const rows = await sql`select s.code, case when s.state = 'shown' and s.shown_at < now() - interval '90 minutes' then 'stale' else s.state end state,
        s.batch_id::int batch_id,
        to_char(s.shown_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') shown_at,
        to_char(s.used_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') used_at, b.name used_branch, s.used_bill_no,
        coalesce(m.full_name, m.display_name) member, m.phone
      from crm.coupon_code_state s left join crm.coupons c on c.id = s.coupon_id
      left join crm.line_members m on m.line_user_id = c.line_user_id
      left join crm.branches b on b.branch_id = s.used_branch_id
      where s.template_id = ${tid} and s.state not in ('ready', 'pending', 'cancelled')
      order by (s.state in ('fraud', 'wrong_series', 'off') or (s.state = 'shown' and s.shown_at < now() - interval '90 minutes')) desc,
               coalesce(s.used_at, s.shown_at) desc nulls last limit 300`;
    const extra = await sql`select e.number code, case when e.used then 'not_ours' else 'not_ours_idle' end state,
        to_char(e.used_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') used_at,
        b.name used_branch, e.used_bill_no from crm.ers_coupon_cards e join crm.coupon_templates t on t.ers_series_id = e.series_id
      left join crm.branches b on b.branch_id = e.used_branch_id
      where t.id = ${tid} and not exists (select 1 from crm.coupon_codes c where c.code = e.number)
      order by e.used desc, e.used_at desc nulls last, e.number limit 200`;
    return Response.json({ ok: true, rows: [...extra, ...rows] });
  }
  if (op === "pos_tick") {
    const key = String(f.key ?? ""), done = f.done === true;
    if (!/^[a-z0-9_]{2,30}$/.test(key)) return bad("bad key");
    const [cur] = await sql`select value from crm.settings where key = 'pos_manual'`;
    let m: any = {}; try { m = cur?.value ? JSON.parse(cur.value) : {}; } catch { m = {}; }
    m[key] = { done, by: actor, at: new Date().toISOString() };
    await sql`insert into crm.settings (key, value, updated_at) values ('pos_manual', ${JSON.stringify(m)}, now())
              on conflict (key) do update set value = excluded.value, updated_at = now()`;
    await log(actor, op, { key, done });
    return Response.json({ ok: true });
  }
  if (op === "rule_save") {
    const p = await parseRule(f);
    if (p.res) return p.res;
    const r = p.r;
    let id = f.id ? Number(f.id) : null;
    if (id) {
      // saving a live rule counts bills from now on (no backdating with the new conditions)
      const u = await sql`update crm.coupon_rules set name = ${r.name}, template_id = ${r.template_id}, group_id = ${r.group_id},
          branch_ids = ${pgArr(r.branch_ids)}::int[], days = ${pgArr(r.days)}::int[], t_from = ${r.t_from}::time, t_to = ${r.t_to}::time,
          categories = ${pgArr(r.categories)}::text[], item_ids = ${pgArr(r.item_ids)}::bigint[], ends_on = ${r.ends_on}::date, min_spend = ${r.min_spend}, multi = ${r.multi}, require_clean = ${r.require_clean},
          armed_at = case when active then now() else armed_at end, updated_at = now()
        where id = ${id} returning id`;
      if (!u.length) return bad("not found", 404);
    } else id = await insertRule(sql, r);
    await log(actor, op, { id, ...r });
    return Response.json({ ok: true, id });
  }
  if (op === "rule_toggle") {
    const id = Number(f.id), on = f.active === true;
    const [cur] = await sql`select r.name, t.active tpl_on from crm.coupon_rules r join crm.coupon_templates t on t.id = r.template_id
        where r.id = ${id}`;
    if (!cur) return bad("not found", 404);
    if (on && !cur.tpl_on) return bad("คูปองของกติกานี้ปิดอยู่ เปิดคูปองในแท็บกติกาคูปองก่อน");
    await sql`update crm.coupon_rules set active = ${on}, armed_at = case when ${on} then now() else armed_at end, updated_at = now()
        where id = ${id}`;
    await log(actor, op, { id, name: cur.name, active: on });
    return Response.json({ ok: true });
  }
  if (op === "rule_preview") {
    const p = await parseRule(f);
    if (p.res) return p.res;
    let out: any = { coupons: 0, members: 0 };
    await sql.begin(async (tx) => {   // the draft rule exists only inside this transaction
      const id = await insertRule(tx, p.r);
      [out] = await tx`select coalesce(sum(units), 0)::int coupons, count(distinct line_user_id)::int members
          from crm.rule_hits(${id}, true)`;
      throw new Rollback();
    }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
    return Response.json({ ok: true, ...out });
  }
  if (op === "group_save") {
    const name = String(f.name ?? "").trim();
    const ids = [...new Set((Array.isArray(f.members) ? f.members : []).map(String))].filter((x) => LINE_ID.test(x));
    if (name.length < 2 || name.length > 60) return badField("name", "ชื่อกลุ่ม 2–60 ตัวอักษร");
    if (ids.length) {
      const [{ n }] = await sql`select count(*)::int n from crm.line_members
          where line_user_id = any(${pgArr(ids)}::text[]) and phone is not null`;
      if (n !== ids.length) return badField("members", "มีสมาชิกที่ไม่ถูกต้อง");
    }
    let id = f.id ? Number(f.id) : null;
    try {
      await sql.begin(async (tx) => {
        if (id) {
          const u = await tx`update crm.member_groups set name = ${name} where id = ${id} returning id`;
          if (!u.length) throw new Error("group not found");
        } else {
          [{ id }] = await tx`insert into crm.member_groups (name) values (${name}) returning id::int id`;
        }
        await tx`delete from crm.member_group_members where group_id = ${id}`;
        if (ids.length) await tx`insert into crm.member_group_members (group_id, line_user_id)
            select ${id}, unnest(${pgArr(ids)}::text[])`;
      });
    } catch (e) {
      if (String(e).includes("member_groups_name_key")) return badField("name", "มีกลุ่มชื่อนี้แล้ว");
      throw e;
    }
    await log(actor, op, { id, name, members: ids.length });   // count only: LINE ids are personal data
    return Response.json({ ok: true, id });
  }
  if (op === "group_delete") {
    const id = Number(f.id);
    const [used] = await sql`select name from crm.coupon_rules where group_id = ${id} limit 1`;
    if (used) return bad(`กลุ่มนี้ใช้อยู่ในกติกา "${used.name}"`, 409);
    const [g] = await sql`delete from crm.member_groups where id = ${id} returning name`;
    if (!g) return bad("not found", 404);
    await log(actor, op, { id, name: g.name });
    return Response.json({ ok: true });
  }
  if (op === "template_delete") {
    // a coupon with copies still usable on members' cards needs `withdraw` (the page asks first); used / expired copies stay as history
    const id = Number(f.id);
    const [tp] = await sql`select title from crm.coupon_templates where id = ${id}`;
    if (!tp) return bad("not found", 404);
    const live = sql`template_id = ${id} and redeemed_at is null and valid_to >= (now() at time zone 'Asia/Bangkok')::date`;
    const [{ n }] = await sql`select count(*)::int n from crm.coupons where ${live}`;
    if (n > 0 && f.withdraw !== true) return Response.json({ ok: false, error: `ยังมีคูปองนี้บนบัตรสมาชิก ${n} ใบที่ยังใช้ได้`, field: "withdraw", active: n }, { status: 409 });
    let withdrawn = 0;
    await sql.begin(async (tx) => {
      if (n > 0) withdrawn = (await tx`delete from crm.coupons where template_id = ${id} and redeemed_at is null
          and valid_to >= (now() at time zone 'Asia/Bangkok')::date returning id`).length;
      await tx`update crm.coupons set template_id = null, rule_id = null
          where template_id = ${id} or rule_id in (select r.id from crm.coupon_rules r where r.template_id = ${id})`;
      await tx`delete from crm.coupon_rules where template_id = ${id}`;
      await tx`delete from crm.coupon_templates where id = ${id}`;
    });
    await log(actor, op, { id, title: tp.title, withdrawn });
    return Response.json({ ok: true, withdrawn });
  }
  if (op === "rule_delete") {   // coupons this rule already gave stay on the cards
    const id = Number(f.id);
    const [r] = await sql`select name from crm.coupon_rules where id = ${id}`;
    if (!r) return bad("not found", 404);
    await sql.begin(async (tx) => {
      await tx`update crm.coupons set rule_id = null where rule_id = ${id}`;
      await tx`delete from crm.coupon_rules where id = ${id}`;
    });
    await log(actor, op, { id, name: r.name });
    return Response.json({ ok: true });
  }
  if (op === "set_setting") {
    const key = String(f.key), value = String(f.value ?? "").trim();
    if (!EDITABLE[key]) return bad("setting not editable");
    if (!EDITABLE[key](value)) return bad("ค่าไม่ถูกต้อง");
    await sql`update crm.settings set value = ${value}, updated_at = now() where key = ${key}`;
    await log(actor, op, { key, value });
    return Response.json({ ok: true });
  }
  if (op === "promo_save") {
    // field names in errors let the page outline the wrong input (Point 2026-11-19)
    const title = String(f.title ?? "").trim(), body = String(f.body ?? "").trim() || null;
    const img = String(f.image_url ?? "").trim() || null;
    const vf = String(f.valid_from ?? ""), vt = String(f.valid_to ?? "");
    const ids = [...new Set((Array.isArray(f.branch_ids) ? f.branch_ids : []).map(Number).filter(Number.isInteger))];
    const sort = Number.isFinite(Number(f.sort)) ? Number(f.sort) : 100, active = f.active === true;
    if (title.length < 2 || title.length > 80) return badField("title", "กรุณาใส่ชื่อโปรโมชั่น (2–80 ตัวอักษร)");
    if (body && body.length > 300) return badField("body", "รายละเอียดยาวเกิน 300 ตัวอักษร");
    if (img && !/^https:\/\/\S+$/.test(img)) return badField("image_url", "ลิงก์รูปต้องขึ้นต้นด้วย https://");
    if (!DAY.test(vf)) return badField("valid_from", "กรุณาเลือกวันเริ่ม");
    if (!DAY.test(vt)) return badField("valid_to", "กรุณาเลือกวันสิ้นสุด");
    if (vt < vf) return badField("valid_to", "วันสิ้นสุดต้องไม่ก่อนวันเริ่ม");
    const blabel = String(f.button_label ?? "").trim() || null, burl = String(f.button_url ?? "").trim() || null;
    if (blabel && blabel.length > 20) return badField("button_label", "ข้อความปุ่มยาวเกิน 20 ตัวอักษร");
    if (blabel && !burl) return badField("button_url", "ใส่ลิงก์ของปุ่มด้วย");
    if (burl && !blabel) return badField("button_label", "ใส่ข้อความบนปุ่มด้วย");
    if (burl && !/^https:\/\/\S+$/.test(burl)) return badField("button_url", "ลิงก์ปุ่มต้องขึ้นต้นด้วย https://");
    if (ids.length) {
      const [{ n }] = await sql`select count(*)::int n from crm.branches where branch_id = any(${sql.array(ids)}::int[]) and active`;
      if (n !== ids.length) return badField("branches", "มีสาขาที่ไม่ถูกต้อง");
    }
    // v25 (0039): link to the ERS promotion; the snapshot is taken here from ers_config (what ERS says now = what was
    // reviewed). Sent only by the edit form, so the on/off switch keeps the link and snapshot as they are.
    const hasLink = "ers_promo_id" in f;
    const ersId = f.ers_promo_id == null || f.ers_promo_id === "" ? null : Number(f.ers_promo_id);
    let snap: any = null;
    if (hasLink && ersId !== null) {
      if (!Number.isInteger(ersId)) return badField("ers_promo_id", "โปร ERS ไม่ถูกต้อง");
      const [ec] = await sql`select value from crm.settings where key = 'ers_config'`;
      try { snap = (JSON.parse(ec?.value ?? "{}").promos || []).find((x: any) => Number(x.id) === ersId) ?? null; } catch { snap = null; }
      if (!snap) return badField("ers_promo_id", "ไม่พบโปรนี้ใน ERS");
    }
    // v29 (0043): days / time, edit form only (like coupons' use window)
    const hasUse = "use_days" in f;
    const udays = [...new Set((Array.isArray(f.use_days) ? f.use_days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort();
    const ufrom = String(f.use_from ?? "").slice(0, 5) || null, uto = String(f.use_to ?? "").slice(0, 5) || null;
    if (hasUse) {
      if (ufrom && !HM.test(ufrom)) return badField("use_from", "เวลาเริ่มไม่ถูกต้อง");
      if (uto && !HM.test(uto)) return badField("use_to", "เวลาสิ้นสุดไม่ถูกต้อง");
      if (!!ufrom !== !!uto) return badField(ufrom ? "use_to" : "use_from", "ใส่เวลาให้ครบทั้งเริ่มและสิ้นสุด");
    }
    const bids = ids.length ? sql.array(ids) : null;
    let id = f.id ? Number(f.id) : null;
    if (id) await sql`update crm.promotions set title = ${title}, body = ${body}, image_url = ${img}, valid_from = ${vf},
                        valid_to = ${vt}, branch_ids = ${bids}::int[], sort = ${sort}, active = ${active},
                        button_label = ${blabel}, button_url = ${burl} where id = ${id}`;
    else [{ id }] = await sql`insert into crm.promotions (title, body, image_url, valid_from, valid_to, branch_ids, sort, active, button_label, button_url)
                        values (${title}, ${body}, ${img}, ${vf}, ${vt}, ${bids}::int[], ${sort}, ${active}, ${blabel}, ${burl}) returning id`;
    if (hasUse) await sql`update crm.promotions set use_days = ${sql.array(udays)}::smallint[], use_from = ${ufrom}::time, use_to = ${uto}::time where id = ${id}`;
    if (hasLink) await sql`update crm.promotions set ers_promo_id = ${ersId}, ers_snapshot = ${snap ? sql.json(snap) : null} where id = ${id}`;
    await log(actor, op, { id, title, valid_from: vf, valid_to: vt, branch_ids: ids.length ? ids : null, active, ...(hasLink ? { ers_promo_id: ersId } : {}), ...(hasUse ? { use_days: udays, use_from: ufrom, use_to: uto } : {}) });
    return Response.json({ ok: true, id });
  }
  if (op === "promo_delete") {
    const [r] = await sql`delete from crm.promotions where id = ${Number(f.id)} returning title`;
    if (!r) return bad("not found", 404);
    await log(actor, op, { id: Number(f.id), title: r.title });
    return Response.json({ ok: true });
  }
  if (op === "reward_save") {
    const code = String(f.item_code ?? ""), name = String(f.display_name ?? "").trim() || null, hidden = f.hidden === true;
    const [r] = await sql`select 1 from crm.pos_rewards where item_code = ${code}`;
    if (!r) return bad("reward not found", 404);
    if (name && name.length > 60) return bad("ชื่อยาวเกิน 60 ตัวอักษร");
    await sql`insert into crm.reward_display (item_code, display_name, hidden) values (${code}, ${name}, ${hidden})
              on conflict (item_code) do update set display_name = excluded.display_name, hidden = excluded.hidden`;
    await log(actor, op, { item_code: code, display_name: name, hidden });
    return Response.json({ ok: true });
  }
  if (op === "test_points_save") {
    const phone = String(f.phone ?? ""), pts = Number(f.points), days = Math.min(14, Math.max(1, Number(f.days) || 3));
    if (!PHONE.test(phone)) return bad("เบอร์ไม่ถูกต้อง");
    if (!Number.isFinite(pts) || pts < 0 || pts > 10000) return bad("แต้มไม่ถูกต้อง");
    await sql.begin(async (tx) => {
      await tx`insert into crm.test_points (phone, points, note, expires_at)
               values (${phone}, ${pts}, ${"set by " + actor}, now() + make_interval(days => ${days}))
               on conflict (phone) do update set points = excluded.points, note = excluded.note, expires_at = excluded.expires_at`;
      await tx`insert into crm.pos_points (phone, points, as_of) values (${phone}, ${pts}, now())
               on conflict (phone) do update set points = excluded.points, as_of = excluded.as_of, synced_at = now()`;
    });
    await log(actor, op, { phone, points: pts, days });
    return Response.json({ ok: true });
  }
  if (op === "test_points_delete") {
    const phone = String(f.phone ?? "");
    await sql`update crm.test_points set expires_at = now() where phone = ${phone}`;
    await log(actor, op, { phone, note: "real ERS balance returns at the next 30-min sync" });
    return Response.json({ ok: true });
  }
  if (op === "change_phone") {
    const id = String(f.id ?? ""), phone = String(f.phone ?? "").replace(/\D/g, ""), note = String(f.note ?? "").trim() || null;
    if (!PHONE.test(phone)) return bad("เบอร์ไม่ถูกต้อง (10 หลัก เช่น 0812345678)");
    const [taken] = await sql`select 1 from crm.line_members where phone = ${phone} and line_user_id <> ${id}`;
    if (taken) return bad("เบอร์นี้เป็นของสมาชิกอื่นแล้ว", 409);
    const [m] = await sql`select phone from crm.line_members where line_user_id = ${id}`;
    if (!m) return bad("not found", 404);
    await sql`select crm.change_phone(${id}, ${phone}, ${actor}, ${note})`;
    await log(actor, op, { id, old: m.phone, new: phone, note });
    return Response.json({ ok: true });
  }
  if (op === "coupon_preview" || op === "coupon_send") {
    const aud = String(f.audience ?? "");
    const ids = await audienceIds(aud);
    const tok = await token();
    const q = await quota(tok);
    if (op === "coupon_preview") {   // v32: + overlap guard (already hold an unused coupon / got a LINE coupon in 7 days / held back)
      const [ov] = await sql`select * from crm.send_overlap(${pgArr(ids)}::text[], ${aud})`;
      return Response.json({ ok: true, recipients: ids.length, quota: q, overlap: ov ?? null });
    }
    const c = f.coupon ?? {};
    const title = String(c.title ?? "").trim(), desc = String(c.description ?? "").trim();
    const start = Date.parse(String(c.start ?? "")), end = Date.parse(String(c.end ?? ""));
    const reward = validReward(c.reward);
    const cond = String(c.usageCondition ?? "").trim(), maxUse = c.maxUse === -1 ? -1 : 1;
    if (!reward) return bad("รางวัลไม่ถูกต้อง");
    if (cond.length > 100) return bad("เงื่อนไขยาวเกิน 100 ตัวอักษร");
    if (Number(f.expect) !== ids.length) return bad(`จำนวนผู้รับเปลี่ยนเป็น ${ids.length} คน กรุณาดูตัวอย่างอีกครั้ง`, 409);
    if (!ids.length) return bad("ไม่มีผู้รับ");
    if (title.length < 2 || title.length > 60) return bad("ชื่อคูปอง 2–60 ตัวอักษร");
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end < Date.now()) return bad("วันเวลาไม่ถูกต้อง");
    if (q.limit !== null && q.used + ids.length > q.limit) return bad(`โควตาไม่พอ: เหลือ ${q.limit - q.used} ข้อความ`);
    const [{ id: sendId }] = await sql`insert into crm.coupon_sends (actor, title, audience, recipients, valid_from, valid_to, quota_before,
          reward, usage_condition, max_use)
        values (${actor}, ${title}, ${aud}, ${ids.length}, ${new Date(start)}, ${new Date(end)}, ${q.used},
          ${sql.json(reward)}, ${cond || null}, ${maxUse}) returning id`;
    await sql`select crm.send_record(${sendId}, ${pgArr(ids)}::text[], ${aud})`;   // v32: who it goes to (+ held back) -> results, overlap guard
    try {
      const { couponId } = await line(tok, "/coupon", {
        title, description: desc || undefined, acquisitionCondition: { type: "normal" }, maxUseCountPerTicket: maxUse,
        ...(cond ? { usageCondition: cond } : {}),
        startTimestamp: Math.floor(start / 1000), endTimestamp: Math.floor(end / 1000), timezone: "ASIA_BANGKOK",
        reward, visibility: "UNLISTED", ...(c.imageUrl ? { imageUrl: String(c.imageUrl) } : {}),
      });
      await sql`update crm.coupon_sends set coupon_id = ${couponId} where id = ${sendId}`;
      const msg = [{ type: "coupon", couponId }];
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        if (chunk.length === 1) await line(tok, "/message/push", { to: chunk[0], messages: msg });
        else await line(tok, "/message/multicast", { to: chunk, messages: msg });
      }
      const after = await quota(tok).catch(() => null);
      await sql`update crm.coupon_sends set quota_after = ${after?.used ?? null} where id = ${sendId}`;
      await log(actor, op, { send_id: sendId, title, audience: aud, recipients: ids.length, coupon_id: couponId, reward, usage_condition: cond || null, max_use: maxUse });
      return Response.json({ ok: true, send_id: sendId, recipients: ids.length, coupon_id: couponId, quota: after });
    } catch (e) {
      await sql`update crm.coupon_sends set error = ${String(e).slice(0, 500)} where id = ${sendId}`;
      throw e;
    }
  }
  return bad("unknown op");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const key = req.headers.get("x-admin-key") ?? "";
  const [s] = await sql`select value from crm.settings where key = 'admin_key_sha256'`;
  if (!key || !s?.value || (await sha256hex(key)) !== s.value) return new Response("forbidden", { status: 403 });
  const actor = (req.headers.get("x-admin-user") ?? "").slice(0, 40) || "unknown";
  try {
    const f = await req.json();
    const op = String(f.op ?? "");
    if (op === "overview") return Response.json({ ok: true, ...(await overview()) });
    if (op === "signup_check") return Response.json({ ok: true, ...(await signupCheck(f)) });
    if (op === "members") return Response.json({ ok: true, ...(await members(f)) });
    if (op === "config") return Response.json({ ok: true, ...(await config()) });
    if (op === "rules_data") return Response.json({ ok: true, ...(await rulesData()) });
    if (op === "pos_setup") return Response.json({ ok: true, ...(await posSetup()) });
    if (op === "member_visits") {   // the detail card's visit list (0024), newest first
      const phone = String(f.phone ?? "");
      if (!PHONE.test(phone)) return bad("เบอร์ไม่ถูกต้อง");
      const visits = await sql`select bill_no, to_char(at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at,
          extract(isodow from at at time zone 'Asia/Bangkok')::int dow, branch_id, channel, bowls::float bowls, pax::float pax,
          spend::float spend, addon::float addon, drinks::float drinks, items, promos
        from crm.pos_member_visits where phone = ${phone} order by at desc limit 500`;
      return Response.json({ ok: true, visits });
    }
    return await write(op, f, actor);
  } catch (e) {
    console.error("crm-admin", e);
    return Response.json({ ok: false, error: String(e).slice(0, 300) }, { status: 500 });
  }
});
