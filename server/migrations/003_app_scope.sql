-- Each system manages its own roles, grants and super admins, and asks to join on its first deploy. Existing roles stay top-level (app_code '').
alter table roles add column app_code text not null default '';
alter table roles drop constraint roles_name_key;
create unique index roles_app_name on roles(app_code, name);

create table app_admins (
  app_code text not null references apps(code) on delete cascade,
  admin_id bigint not null references admins(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (app_code, admin_id)
);
create index app_admins_admin_id on app_admins(admin_id);

-- Backends that asked to join on deploy and wait for a top-level super admin. Approving one creates the
-- app (or, if it exists, adds the key to it), so app_code is deliberately not a foreign key.
create table registrations (
  id bigserial primary key,
  app_code text not null,
  name text not null,
  key_hash text not null unique, -- of the service key the backend generated; useless until approved
  key_prefix text not null,
  manifest jsonb not null,       -- its declaration, applied on approval
  ip text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
