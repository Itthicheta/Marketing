// crm-groups — audience groups made from the Members filters (Point 2026-12-01, migration 0045).
// Caller: the sales site's Pages Function /api/crm (ops starting with grp_ come here), with x-admin-key = Pages secret
// CRM_ADMIN_KEY, x-admin-user and x-admin-role (from the signed session). verify_jwt = false (the admin key is the guard).
// POST {op, ...}:
//   grp_list                              -> every group: kind, filters, live, hold-out, size, reachable, consented, rules using it
//   grp_count   {filters}                 -> how many LINE members match right now (crm.group_match)
//   grp_save    {id?, name, filters, live, holdout_pct}  -> saves a filter group and matches it now
//   grp_refresh {id}                      -> re-match a filter group now
//   grp_results {id?}                     -> LINE coupon sends (to that group, or all): sent / came back in 14 days / held back
//   grp_export  {id}                      -> name + phone list (ADMIN role only; logged as a count)
// The filter logic lives in ONE place: SQL crm.group_match (mirrors site/crm/crm.js crmMDefs). LINE ids never go to the log.
// v1 (2026-12-01).
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const bad = (error: string, status = 400, field?: string) => Response.json({ ok: false, error, ...(field ? { field } : {}) }, { status });
const log = (actor: string, op: string, detail: unknown) =>
  sql`insert into crm.admin_log (actor, op, detail) values (${actor}, ${op}, ${sql.json(detail as any)})`;
// the Members-tab filters a group may keep (same keys / values as crmMDefs)
const ALLOWED: Record<string, RegExp> = {
  src: /^(both|line)$/, life: /^(l30|l60|l120|lold|lnever)$/, freq: /^(f1|f23|f4)$/, spend: /^(top|mid|low)$/, home: /^\d{1,4}$/,
  habit: /^(wl|wd|we)$/, pts: /^(ready|near|has|none)$/, cpn: /^(open|used|never)$/, bday: /^(this|[1-9]|1[0-2])$/, new: /^n30$/,
};
function cleanFilters(v: any): Record<string, string> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const k of Object.keys(v)) {
    if (v[k] == null || v[k] === "") continue;
    if (!ALLOWED[k] || !ALLOWED[k].test(String(v[k]))) return null;
    out[k] = String(v[k]);
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const key = req.headers.get("x-admin-key") ?? "";
  const [s] = await sql`select value from crm.settings where key = 'admin_key_sha256'`;
  if (!key || !s?.value || (await sha256hex(key)) !== s.value) return new Response("forbidden", { status: 403 });
  const actor = (req.headers.get("x-admin-user") ?? "").slice(0, 40) || "unknown";
  const role = req.headers.get("x-admin-role") ?? "";
  try {
    const f = await req.json();
    const op = String(f.op ?? "");
    if (op === "grp_list") {
      await sql`select crm.groups_refresh_all()`;
      const groups = await sql`select g.id::int id, g.name, g.kind, g.filters, g.live, g.holdout_pct, g.created_by,
          to_char(g.created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') created,
          to_char(g.refreshed_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') refreshed,
          (select count(*)::int from crm.member_group_members gm where gm.group_id = g.id) n,
          (select count(*)::int from crm.group_split(g.id) x where not x.held) reach,
          (select count(*)::int from crm.group_split(g.id) x where x.held) held,
          (select count(*)::int from crm.member_group_members gm join crm.line_members lm using (line_user_id)
             where gm.group_id = g.id and lm.blocked_at is null and lm.consent_at is not null) consented,
          (select coalesce(json_agg(r.name order by r.name), '[]') from crm.coupon_rules r where r.group_id = g.id) rules,
          (select count(*)::int from crm.coupon_sends cs where cs.audience = 'group:' || g.id and cs.error is null) sends
        from crm.member_groups g order by g.kind desc, g.name`;
      const [tot] = await sql`select count(*)::int n from crm.line_members where phone is not null and blocked_at is null`;
      return Response.json({ ok: true, groups, members_total: tot.n, admin: role === "admin" });
    }
    if (op === "grp_count") {
      const fl = cleanFilters(f.filters);
      if (!fl) return bad("ตัวกรองไม่ถูกต้อง", 400, "filters");
      const [c] = await sql`select count(*)::int n from crm.group_match(${sql.json(fl)}::jsonb)`;
      const [tot] = await sql`select count(*)::int n from crm.line_members where phone is not null and blocked_at is null`;
      return Response.json({ ok: true, n: c.n, members_total: tot.n });
    }
    if (op === "grp_save") {
      const name = String(f.name ?? "").trim(), fl = cleanFilters(f.filters);
      const live = f.live === true, hold = Number(f.holdout_pct ?? 0);
      if (name.length < 2 || name.length > 60) return bad("ชื่อกลุ่ม 2–60 ตัวอักษร", 400, "name");
      if (!fl) return bad("ตัวกรองไม่ถูกต้อง", 400, "filters");
      if (!Object.keys(fl).length) return bad("เลือกตัวกรองอย่างน้อย 1 อย่าง", 400, "filters");
      if (![0, 10, 20, 30].includes(hold)) return bad("สัดส่วนกลุ่มเปรียบเทียบไม่ถูกต้อง", 400, "holdout_pct");
      let id = f.id ? Number(f.id) : null, n = 0;
      try {
        await sql.begin(async (tx) => {
          if (id) {
            const u = await tx`update crm.member_groups set name = ${name}, filters = ${sql.json(fl)}, live = ${live}, holdout_pct = ${hold}
                where id = ${id} and kind = 'filter' returning id`;
            if (!u.length) throw new Error("group not found");
          } else {
            [{ id }] = await tx`insert into crm.member_groups (name, kind, filters, live, holdout_pct, created_by)
                values (${name}, 'filter', ${sql.json(fl)}, ${live}, ${hold}, ${actor}) returning id::int id`;
          }
          const [r] = await tx`select crm.group_refresh(${id}, true) n`;
          n = r.n ?? 0;
        });
      } catch (e) {
        if (String(e).includes("member_groups_name_key")) return bad("มีกลุ่มชื่อนี้แล้ว", 409, "name");
        if (String(e).includes("group not found")) return bad("ไม่พบกลุ่ม", 404);
        throw e;
      }
      await log(actor, op, { id, name, filters: fl, live, holdout_pct: hold, members: n });   // count only
      return Response.json({ ok: true, id, n });
    }
    if (op === "grp_refresh") {
      const [r] = await sql`select crm.group_refresh(${Number(f.id)}, true) n`;
      if (r.n == null) return bad("ไม่พบกลุ่ม", 404);
      return Response.json({ ok: true, n: r.n });
    }
    if (op === "grp_results") {
      const aud = f.id ? "group:" + Number(f.id) : null;
      const rows = await sql`select id::int id, to_char(at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') at, title, audience,
          sent, back, held, held_back, (now() - at < interval '14 days') running from crm.send_results(${aud})`;
      return Response.json({ ok: true, rows });
    }
    if (op === "grp_export") {
      if (role !== "admin") return bad("เฉพาะผู้ดูแลระบบ", 403);
      const id = Number(f.id);
      const [g] = await sql`select name from crm.member_groups where id = ${id}`;
      if (!g) return bad("ไม่พบกลุ่ม", 404);
      const rows = await sql`select coalesce(lm.full_name, lm.display_name, '') name, lm.phone, to_char(lm.birthday, 'YYYY-MM-DD') birthday,
          s.visits, to_char(coalesce(s.last_visit, (x.last_bill_at at time zone 'Asia/Bangkok')::date), 'YYYY-MM-DD') last_visit,
          x.points::float points, sp.held
        from crm.group_split(${id}) sp join crm.line_members lm on lm.line_user_id = sp.line_user_id
        left join crm.pos_member_stats s on s.phone = lm.phone left join crm.pos_points x on x.phone = lm.phone
        order by 1`;
      await log(actor, op, { id, name: g.name, rows: rows.length });   // who exported how many; never the rows
      return Response.json({ ok: true, name: g.name, rows });
    }
    return bad("unknown op");
  } catch (e) {
    console.error("crm-groups", String(e).slice(0, 300));
    return Response.json({ ok: false, error: String(e).slice(0, 200) }, { status: 500 });
  }
});
