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


-- Server-authoritative player movement. Only the Telegram-verified Edge Function's
-- service_role client may execute this function.
alter table public.telegram_characters
  add column if not exists last_move_at timestamptz;

create or replace function public.move_telegram_character(
  p_telegram_id bigint,
  p_dx double precision,
  p_dy double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player public.telegram_characters%rowtype;
  v_now timestamptz := clock_timestamp();
  v_elapsed double precision;
  v_step double precision;
  v_len double precision;
  v_dx double precision;
  v_dy double precision;
  v_x double precision;
  v_y double precision;
begin
  if p_telegram_id is null or p_telegram_id <= 0
     or p_dx is null or p_dy is null
     or abs(p_dx) > 1 or abs(p_dy) > 1 then
    raise exception 'invalid movement';
  end if;

  select * into v_player
  from public.telegram_characters
  where telegram_id = p_telegram_id
  for update;

  if not found then
    raise exception 'character not found';
  end if;

  v_elapsed := case
    when v_player.last_move_at is null then 0.10
    else extract(epoch from (v_now - v_player.last_move_at))
  end;

  if v_elapsed < 0.04 then
    return jsonb_build_object('x', v_player.x, 'y', v_player.y, 'hp', v_player.hp);
  end if;

  v_elapsed := least(greatest(v_elapsed, 0.04), 0.15);
  v_len := sqrt(p_dx * p_dx + p_dy * p_dy);
  if v_len = 0 then
    update public.telegram_characters set last_move_at = v_now where telegram_id = p_telegram_id;
    return jsonb_build_object('x', v_player.x, 'y', v_player.y, 'hp', v_player.hp);
  end if;

  v_dx := p_dx / greatest(1.0, v_len);
  v_dy := p_dy / greatest(1.0, v_len);
  v_step := 180.0 * v_elapsed;
  v_x := least(greatest(v_player.x + v_dx * v_step, 34), 866);
  v_y := least(greatest(v_player.y + v_dy * v_step, 55), 566);

  -- Expanded obstacle bounds include the player's 14px collision radius.
  if not ((v_x between 196 and 344) and (v_player.y between 155 and 205)) then
    v_player.x := v_x;
  end if;
  if not ((v_player.x between 502 and 554) and (v_y between 269 and 427)) then
    v_player.y := v_y;
  end if;

  update public.telegram_characters
  set x = v_player.x, y = v_player.y, last_move_at = v_now, updated_at = v_now
  where telegram_id = p_telegram_id;

  return jsonb_build_object('x', v_player.x, 'y', v_player.y, 'hp', v_player.hp);
end;
$$;

revoke all on function public.move_telegram_character(bigint, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.move_telegram_character(bigint, double precision, double precision)
  to service_role;


-- Per-Telegram-character monster state and server-authoritative combat.
alter table public.telegram_characters
  add column if not exists last_attack_at timestamptz,
  add column if not exists last_damage_at timestamptz;

create table if not exists public.telegram_player_monsters (
  telegram_id bigint not null references public.telegram_characters(telegram_id) on delete cascade,
  monster_id integer not null check (monster_id between 1 and 3),
  x real not null,
  y real not null,
  hp integer not null default 3 check (hp between 0 and 3),
  respawn_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (telegram_id, monster_id)
);
alter table public.telegram_player_monsters enable row level security;
revoke all on public.telegram_player_monsters from public, anon, authenticated;
grant all on public.telegram_player_monsters to service_role;

-- The combat_tick function is deployed directly to Supabase and is the authoritative
-- movement/combat transaction. It validates attacks, monster AI, damage and respawns.


-- Persistent shared city world: players contribute asynchronously to one common settlement.
create table if not exists public.city_state (
  id integer primary key check (id = 1),
  city_name text not null default 'Эверград',
  wood integer not null default 120,
  stone integer not null default 90,
  knowledge integer not null default 0,
  population integer not null default 10,
  houses integer not null default 0,
  libraries integer not null default 0,
  workshops integer not null default 0,
  level integer not null default 1,
  updated_at timestamptz not null default now()
);
insert into public.city_state (id) values (1) on conflict (id) do nothing;
alter table public.city_state enable row level security;
revoke all on public.city_state from anon, authenticated;

create table if not exists public.city_events (
  id bigint generated always as identity primary key,
  display_name text not null,
  action text not null,
  message text not null,
  created_at timestamptz not null default now()
);
alter table public.city_events enable row level security;
revoke all on public.city_events from anon, authenticated;
grant select on public.city_events to anon, authenticated;
drop policy if exists "City history is public" on public.city_events;
create policy "City history is public" on public.city_events for select to anon, authenticated using (true);

create table if not exists public.city_action_cooldowns (
  telegram_id bigint primary key,
  last_action_at timestamptz not null default now()
);
alter table public.city_action_cooldowns enable row level security;
revoke all on public.city_action_cooldowns from public, anon, authenticated;
grant all on public.city_action_cooldowns to service_role;

create or replace function public.city_action(
  p_telegram_id bigint,
  p_display_name text,
  p_action text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_city public.city_state%rowtype;
  v_last timestamptz;
  v_message text;
begin
  if p_telegram_id is null or p_telegram_id <= 0
     or p_action not in ('gather_wood','gather_stone','research','build_house','build_library','build_workshop') then
    raise exception 'invalid city action';
  end if;
  insert into public.city_action_cooldowns(telegram_id,last_action_at)
  values(p_telegram_id, '-infinity'::timestamptz)
  on conflict (telegram_id) do nothing;
  select last_action_at into v_last from public.city_action_cooldowns
  where telegram_id=p_telegram_id for update;
  if clock_timestamp() - v_last < interval '1.5 seconds' then
    raise exception 'Подожди немного перед следующим действием';
  end if;
  select * into v_city from public.city_state where id=1 for update;

  if p_action='gather_wood' then
    update public.city_state set wood=wood+12, updated_at=now() where id=1;
    v_message := coalesce(nullif(left(p_display_name,40),''),'Житель') || ' принёс 12 единиц древесины.';
  elsif p_action='gather_stone' then
    update public.city_state set stone=stone+8, updated_at=now() where id=1;
    v_message := coalesce(nullif(left(p_display_name,40),''),'Житель') || ' добыл 8 единиц камня.';
  elsif p_action='research' then
    if v_city.wood < 12 or v_city.stone < 8 then raise exception 'Для исследования нужно 12 древесины и 8 камня'; end if;
    update public.city_state set wood=wood-12, stone=stone-8, knowledge=knowledge+5, updated_at=now() where id=1;
    v_message := coalesce(nullif(left(p_display_name,40),''),'Житель') || ' внёс вклад в исследования (+5 знаний).';
  elsif p_action='build_house' then
    if v_city.wood < 25 or v_city.stone < 15 then raise exception 'Для дома нужно 25 древесины и 15 камня'; end if;
    update public.city_state set wood=wood-25, stone=stone-15, houses=houses+1, population=population+5, updated_at=now() where id=1;
    v_message := coalesce(nullif(left(p_display_name,40),''),'Житель') || ' построил жилой дом. Население выросло на 5.';
  elsif p_action='build_library' then
    if v_city.wood < 35 or v_city.stone < 20 then raise exception 'Для библиотеки нужно 35 древесины и 20 камня'; end if;
    update public.city_state set wood=wood-35, stone=stone-20, libraries=libraries+1, knowledge=knowledge+10, updated_at=now() where id=1;
    v_message := coalesce(nullif(left(p_display_name,40),''),'Житель') || ' построил библиотеку. Город получил 10 знаний.';
  elsif p_action='build_workshop' then
    if v_city.wood < 30 or v_city.stone < 25 then raise exception 'Для мастерской нужно 30 древесины и 25 камня'; end if;
    update public.city_state set wood=wood-30, stone=stone-25, workshops=workshops+1, updated_at=now() where id=1;
    v_message := coalesce(nullif(left(p_display_name,40),''),'Житель') || ' построил мастерскую.';
  end if;

  update public.city_action_cooldowns set last_action_at=clock_timestamp() where telegram_id=p_telegram_id;
  update public.city_state set level=1+floor(knowledge/50.0)::integer, updated_at=now() where id=1;
  insert into public.city_events(display_name,action,message)
  values(coalesce(nullif(left(p_display_name,40),''),'Житель'),p_action,v_message);
  select * into v_city from public.city_state where id=1;
  return to_jsonb(v_city);
end;
$$;
revoke all on function public.city_action(bigint,text,text) from public, anon, authenticated;
grant execute on function public.city_action(bigint,text,text) to service_role;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='city_events') then
    alter publication supabase_realtime add table public.city_events;
  end if;
end $$;


-- Shared city contribution leaderboard. Private to service_role; exposed through the verified Telegram Edge Function.
create table if not exists public.city_contributions (
  telegram_id bigint primary key,
  display_name text not null,
  wood_gathered bigint not null default 0,
  stone_gathered bigint not null default 0,
  knowledge_added bigint not null default 0,
  buildings_built bigint not null default 0,
  total_actions bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.city_contributions enable row level security;
revoke all on public.city_contributions from public, anon, authenticated;
grant all on public.city_contributions to service_role;
