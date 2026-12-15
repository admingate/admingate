-- Each system manages its own roles, grants and super admins; registration keys let a system
-- register itself on first deploy. Existing roles stay top-level (app_code '').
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

create table register_keys (
  id bigserial primary key,
  name text not null,
  owner_id bigint not null references admins(id),
  key_hash text not null unique,
  key_prefix text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- The registration key that created the system; null = created in the portal.
alter table apps add column register_key_id bigint references register_keys(id);
