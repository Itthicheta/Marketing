// site-auth — logins for the sales / CRM website (Point 2026-12-01, migration 0044 crm.site_users).
// Callers: the sales site's Pages Functions only (functions/_middleware.js for login / check, functions/api/accounts.js
// for the Accounts tab), with x-admin-key = Pages secret CRM_ADMIN_KEY (sha256 = crm.settings.admin_key_sha256).
// The browser never reaches this function directly. verify_jwt = false (the admin key is the guard).
// POST {op, ...}:
//   login  {username, password}        -> {ok, role} | {ok:false, error}   (5 wrong in a row = locked 15 minutes)
//   check  {username}                  -> {ok, found, active, role}        (middleware re-check of a session)
//   list / save / delete               -> the Accounts tab; need x-admin-role: admin (from the signed session) and,
//                                         when the actor is a row here, that row must be an active admin right now.
// Passwords: PBKDF2-SHA256, 100,000 rounds, 16-byte salt per user. A password is never logged, stored or returned.
// v1 (2026-12-01).
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2 });
const NAME = /^[a-z0-9_-]{3,30}$/;
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));
async function sha256hex(s: string) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }
async function pbkdf2(password: string, saltHex: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: 100_000 }, key, 256));
}
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const bad = (error: string, status = 400, field?: string) => Response.json({ ok: false, error, ...(field ? { field } : {}) }, { status });
const log = (actor: string, op: string, detail: unknown) =>
  sql`insert into crm.admin_log (actor, op, detail) values (${actor}, ${op}, ${sql.json(detail as any)})`;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const key = req.headers.get("x-admin-key") ?? "";
  const [s] = await sql`select value from crm.settings where key = 'admin_key_sha256'`;
  if (!key || !s?.value || (await sha256hex(key)) !== s.value) return new Response("forbidden", { status: 403 });
  try {
    const f = await req.json();
    const op = String(f.op ?? "");
    const username = String(f.username ?? "").trim().toLowerCase();

    if (op === "login") {
      const password = String(f.password ?? "");
      const [u] = NAME.test(username) ? await sql`select pw_salt, pw_hash, role, active, locked_until > now() locked from crm.site_users where username = ${username}` : [];
      if (!u || !u.active) return Response.json({ ok: false, error: "bad" });
      if (u.locked) return Response.json({ ok: false, error: "locked" });
      if (!same(await pbkdf2(password, u.pw_salt), u.pw_hash)) {
        await sql`update crm.site_users set failed_n = failed_n + 1,
            locked_until = case when failed_n + 1 >= 5 then now() + interval '15 minutes' else locked_until end where username = ${username}`;
        return Response.json({ ok: false, error: "bad" });
      }
      await sql`update crm.site_users set failed_n = 0, locked_until = null, last_login_at = now() where username = ${username}`;
      return Response.json({ ok: true, role: u.role });
    }
    if (op === "check") {
      const [u] = NAME.test(username) ? await sql`select role, active from crm.site_users where username = ${username}` : [];
      return Response.json({ ok: true, found: !!u, active: !!u?.active, role: u?.role ?? null });
    }

    // ---- the Accounts tab: admins only ----
    const actor = (req.headers.get("x-admin-user") ?? "").slice(0, 40).toLowerCase() || "unknown";
    if (req.headers.get("x-admin-role") !== "admin") return bad("เฉพาะผู้ดูแลระบบ", 403);
    const [me] = await sql`select role, active from crm.site_users where username = ${actor}`;
    if (me && !(me.active && me.role === "admin")) return bad("เฉพาะผู้ดูแลระบบ", 403);   // not in the table = built-in admin

    if (op === "list") {
      const users = await sql`select username, role, active, note, created_by,
          to_char(created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') created,
          to_char(last_login_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') last_login,
          coalesce(locked_until > now(), false) locked from crm.site_users order by role, username`;
      return Response.json({ ok: true, users, me: actor });
    }
    if (op === "save") {
      const isNew = f.is_new === true, role = String(f.role ?? "staff"), active = f.active !== false;
      const note = String(f.note ?? "").trim().slice(0, 60) || null;
      const password = f.password == null ? "" : String(f.password);
      if (!NAME.test(username)) return bad("ชื่อผู้ใช้ 3–30 ตัว: a–z 0–9 _ -", 400, "username");
      if (role !== "admin" && role !== "staff") return bad("สิทธิ์ไม่ถูกต้อง", 400, "role");
      if ((isNew || password) && (password.length < 8 || password.length > 100)) return bad("รหัสผ่านอย่างน้อย 8 ตัวอักษร", 400, "password");
      if (!isNew && username === actor && (!active || role !== "admin")) return bad("ปิดหรือลดสิทธิ์บัญชีของตัวเองไม่ได้", 400, "role");
      let salt = "", hash = "";
      if (password) { salt = hex(crypto.getRandomValues(new Uint8Array(16))); hash = await pbkdf2(password, salt); }
      if (isNew) {
        const ins = await sql`insert into crm.site_users (username, pw_salt, pw_hash, role, active, note, created_by)
            values (${username}, ${salt}, ${hash}, ${role}, ${active}, ${note}, ${actor}) on conflict (username) do nothing returning username`;
        if (!ins.length) return bad("มีชื่อผู้ใช้นี้แล้ว", 409, "username");
      } else {
        const up = password
          ? await sql`update crm.site_users set role = ${role}, active = ${active}, note = ${note}, pw_salt = ${salt}, pw_hash = ${hash},
              failed_n = 0, locked_until = null, updated_at = now() where username = ${username} returning username`
          : await sql`update crm.site_users set role = ${role}, active = ${active}, note = ${note},
              failed_n = 0, locked_until = null, updated_at = now() where username = ${username} returning username`;
        if (!up.length) return bad("ไม่พบบัญชีนี้", 404);
      }
      await log(actor, "account_save", { username, role, active, note, is_new: isNew, password_changed: !!password });   // never the password
      return Response.json({ ok: true });
    }
    if (op === "delete") {
      if (username === actor) return bad("ลบบัญชีของตัวเองไม่ได้");
      const del = await sql`delete from crm.site_users where username = ${username} returning username`;
      if (!del.length) return bad("ไม่พบบัญชีนี้", 404);
      await log(actor, "account_delete", { username });
      return Response.json({ ok: true });
    }
    return bad("unknown op");
  } catch (e) {
    console.error("site-auth", String(e).slice(0, 200));
    return Response.json({ ok: false, error: "server error" }, { status: 500 });
  }
});
