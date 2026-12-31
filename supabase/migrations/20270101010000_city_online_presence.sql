create table if not exists public.city_presence (
  telegram_id bigint primary key,
  display_name text not null,
  activity text not null default 'Осматривает город',
  last_seen timestamptz not null default now()
);
create index if not exists city_presence_last_seen_idx on public.city_presence(last_seen desc);
alter table public.city_presence enable row level security;
revoke all on public.city_presence from public, anon, authenticated;
grant all on public.city_presence to service_role;
