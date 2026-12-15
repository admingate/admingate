-- Usernames are case-insensitive: store them lower-case and enforce uniqueness on lower(username).
do $$
declare dup text;
begin
  select string_agg(u, ', ') into dup from (
    select lower(username) u from admins group by 1 having count(*) > 1) d;
  if dup is not null then
    raise exception 'admins differ only by letter case (%); rename them before upgrading', dup;
  end if;
  update admins set username = lower(username) where username <> lower(username);
end $$;
create unique index admins_username_lower on admins (lower(username));
