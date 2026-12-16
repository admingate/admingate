-- The heading an app is listed under in the portal; '' = none.
alter table apps add column group_name text not null default '';
