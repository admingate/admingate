-- The key AdminGate signs identities with, made on the first start and shared by all copies.
create table signing_key (
  id int primary key default 1 check (id = 1),
  seed bytea not null
);

-- What systems belong to: the shell lists them by project.
create table projects (
  id bigserial primary key,
  name text not null unique,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table systems (
  code text primary key,
  name text not null,
  project bigint references projects(id), -- null = in none; a project with systems cannot be deleted
  icon text not null default '',
  web_url text not null,
  api_url text not null default '',       -- '' = a frontend only
  color int generated always as identity, -- its number, from which the shell makes a colour unlike those of the others
  perms jsonb not null default '[]',      -- [{code, name}] as last read from the backend
  sort int not null default 0,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table accounts (
  id bigserial primary key,
  username text not null unique check (username = lower(username)),
  name text not null,
  password_hash text not null,
  is_top boolean not null default false,                      -- manages systems and admins, enters no system
  home text references systems(code) on delete cascade,       -- the system that made the account; null = the top level
  enabled boolean not null default true,
  failed_logins int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  check (not is_top or home is null)
);
create index accounts_home on accounts(home);

create table sessions (
  token_hash text primary key,
  account_id bigint not null references accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ip text not null default '',
  user_agent text not null default ''
);
create index sessions_account on sessions(account_id);

-- Who may enter a system. An admin of a system holds all its permissions.
create table members (
  system text not null references systems(code) on delete cascade,
  account_id bigint not null references accounts(id) on delete cascade,
  is_admin boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (system, account_id)
);
create index members_account on members(account_id);

create table roles (
  id bigserial primary key,
  system text not null references systems(code) on delete cascade,
  name text not null,
  perms text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (system, name),
  unique (system, id)
);

-- Both keys carry the system, so nobody can hold a role of another one.
create table member_roles (
  system text not null,
  account_id bigint not null,
  role_id bigint not null,
  primary key (account_id, role_id),
  foreign key (system, account_id) references members(system, account_id) on delete cascade,
  foreign key (system, role_id) references roles(system, id) on delete cascade
);
create index member_roles_role on member_roles(system, role_id);

create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  system text,                            -- null = the top level; kept after the system is deleted
  actor text not null,
  action text not null,
  target text not null default '',
  detail jsonb,
  ip text not null default ''
);
create index audit_log_system on audit_log(system, id);
