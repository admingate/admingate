-- Each system manages its own roles, grants and super admins. Existing roles stay top-level (app_code '').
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
