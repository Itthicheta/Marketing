-- 0044 (Point 2026-12-01): logins for the sales / CRM website, managed from the site's own Accounts tab.
-- Before: only the Pages secret USERS_JSON (still works, as built-in admins / break-glass).
-- Passwords: PBKDF2-SHA256, 100,000 rounds, 16-byte random salt per user (hex). Never the password itself.
-- Read / written only by the Edge Function site-auth (direct DB connection); RLS on with no policy = no API access.
create table if not exists crm.site_users (
  username      text primary key check (username ~ '^[a-z0-9_-]{3,30}$'),
  pw_salt       text not null,
  pw_hash       text not null,
  role          text not null default 'staff' check (role in ('admin', 'staff')),
  active        boolean not null default true,
  note          text,
  created_at    timestamptz not null default now(),
  created_by    text,
  updated_at    timestamptz not null default now(),
  last_login_at timestamptz,
  failed_n      int not null default 0,          -- wrong passwords in a row
  locked_until  timestamptz                      -- 5 wrong in a row -> locked 15 minutes
);
alter table crm.site_users enable row level security;
