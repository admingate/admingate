create table admins (
  id bigserial primary key,
  username text not null unique,
  name text not null default '',
  password_hash text not null,
  enabled boolean not null default true,
  is_super boolean not null default false,
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table sessions (
  id text primary key,
  admin_id bigint not null references admins(id) on delete cascade,
  refresh_hash text not null unique,
  prev_refresh_hash text,
  rotated_at timestamptz,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ip text not null default '',
  user_agent text not null default '',
  revoked_at timestamptz,
  revoke_reason text
);
create index sessions_admin_id on sessions(admin_id);
create index sessions_prev_refresh_hash on sessions(prev_refresh_hash);

create table roles (
  id bigserial primary key,
  name text not null unique,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table role_permissions (
  role_id bigint not null references roles(id) on delete cascade,
  perm text not null,
  primary key (role_id, perm)
);
create index role_permissions_perm on role_permissions(perm);

create table admin_roles (
  admin_id bigint not null references admins(id) on delete cascade,
  role_id bigint not null references roles(id) on delete cascade,
  primary key (admin_id, role_id)
);

create table apps (
  code text primary key,
  name text not null,
  entry text,
  styles jsonb not null default '[]',
  version text,
  protocol int,
  api_base text not null default '',
  pages jsonb not null default '[]',
  sort int not null default 0,
  enabled boolean not null default true,
  published_by text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app_versions (
  id bigserial primary key,
  app_code text not null references apps(code) on delete cascade,
  version text not null,
  name text not null,
  entry text not null,
  styles jsonb not null,
  protocol int not null,
  api_base text not null,
  pages jsonb not null,
  published_by text not null,
  created_at timestamptz not null default now(),
  unique (app_code, version)
);

create table permissions (
  code text primary key,
  app_code text not null,
  name text not null,
  type text not null check (type in ('menu', 'api')),
  sort int not null default 0,
  unused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index permissions_app_code on permissions(app_code);

create table routes (
  app_code text not null,
  idx int not null,
  method text not null,
  path text not null,
  perm text not null,
  primary key (app_code, idx)
);

create table app_keys (
  id bigserial primary key,
  app_code text not null references apps(code) on delete cascade,
  kind text not null check (kind in ('service', 'publish')),
  name text not null,
  key_hash text not null unique,
  key_prefix text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_type text not null,
  actor_id text not null default '',
  actor_name text not null default '',
  action text not null,
  target_type text not null default '',
  target_id text not null default '',
  before jsonb,
  after jsonb,
  ip text not null default ''
);
create index audit_log_action on audit_log(action, id);
create index audit_log_target on audit_log(target_type, target_id, id);
