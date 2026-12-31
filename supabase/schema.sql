-- DungeonOnline managed backend. Run in Supabase SQL Editor.
create table if not exists public.world_presence (user_id text primary key, display_name text not null default 'Путник', x real not null default 450, y real not null default 300, updated_at timestamptz not null default now());
alter table public.world_presence enable row level security;
drop policy if exists "presence readable by everyone" on public.world_presence;
create policy "presence readable by everyone" on public.world_presence for select using (true);
drop policy if exists "presence insert allowed" on public.world_presence;
create policy "presence insert allowed" on public.world_presence for insert with check (true);
drop policy if exists "presence update allowed" on public.world_presence;
create policy "presence update allowed" on public.world_presence for update using (true) with check (true);

do $
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'world_presence'
  ) then
    alter publication supabase_realtime add table public.world_presence;
  end if;
end $;


-- Per-account character save. Each authenticated user can read/write only their own row.
create table if not exists public.character_saves (
  user_id uuid primary key references auth.users(id) on delete cascade,
  x real not null default 432,
  y real not null default 300,
  hp integer not null default 100 check (hp between 1 and 100),
  updated_at timestamptz not null default now()
);

alter table public.character_saves enable row level security;

drop policy if exists "Players can read their own character" on public.character_saves;
create policy "Players can read their own character"
  on public.character_saves for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Players can create their own character" on public.character_saves;
create policy "Players can create their own character"
  on public.character_saves for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Players can update their own character" on public.character_saves;
create policy "Players can update their own character"
  on public.character_saves for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.character_saves to authenticated;


-- Telegram identity is verified by the Edge Function using the bot token.
-- The browser cannot read or write this table directly; only service-role Edge Function access is allowed.
create table if not exists public.telegram_characters (
  telegram_id bigint primary key,
  username text,
  first_name text,
  last_name text,
  x real not null default 432,
  y real not null default 300,
  hp integer not null default 100 check (hp between 1 and 100),
  updated_at timestamptz not null default now()
);
alter table public.telegram_characters enable row level security;
revoke all on public.telegram_characters from anon, authenticated;

grant all on public.telegram_characters to service_role;
