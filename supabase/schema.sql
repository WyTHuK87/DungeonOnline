-- DungeonOnline managed backend. Run in Supabase SQL Editor.
create table if not exists public.world_presence (user_id text primary key, display_name text not null default 'Путник', x real not null default 450, y real not null default 300, updated_at timestamptz not null default now());
alter table public.world_presence enable row level security;
create policy "presence readable by everyone" on public.world_presence for select using (true);
create policy "presence insert allowed" on public.world_presence for insert with check (true);
create policy "presence update allowed" on public.world_presence for update using (true) with check (true);
alter publication supabase_realtime add table public.world_presence;
