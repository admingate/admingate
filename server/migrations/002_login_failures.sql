-- Wrong passwords are counted for each address they come from, so that a stranger cannot lock somebody out.
create table login_failures (
  account_id bigint not null references accounts(id) on delete cascade,
  network text not null,                  -- an address, with IPv6 its /64
  failures int not null,
  locked_until timestamptz,
  at timestamptz not null default now(),
  primary key (account_id, network)
);
alter table accounts drop column failed_logins, drop column locked_until;
