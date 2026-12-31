-- Daily city missions, rewards and reputation.
-- Applied to the hosted project on 2027-01-01; kept here as the repository migration record.

alter table public.city_contributions
  add column if not exists reputation bigint not null default 0;

create table if not exists public.city_daily_progress (
  telegram_id bigint not null,
  task_date date not null,
  gather_actions integer not null default 0,
  buildings_built integer not null default 0,
  research_actions integer not null default 0,
  claimed_gather boolean not null default false,
  claimed_builder boolean not null default false,
  claimed_scholar boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (telegram_id, task_date)
);
alter table public.city_daily_progress enable row level security;
revoke all on public.city_daily_progress from public, anon, authenticated;
grant all on public.city_daily_progress to service_role;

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
  v_name text;
  v_today date := (now() at time zone 'utc')::date;
begin
  if p_telegram_id is null or p_telegram_id <= 0
     or p_action not in ('gather_wood','gather_stone','research','build_house','build_library','build_workshop') then
    raise exception 'invalid city action';
  end if;
  v_name := coalesce(nullif(left(p_display_name,40),''),'Житель');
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
    v_message := v_name || ' принёс 12 единиц древесины.';
  elsif p_action='gather_stone' then
    update public.city_state set stone=stone+8, updated_at=now() where id=1;
    v_message := v_name || ' добыл 8 единиц камня.';
  elsif p_action='research' then
    if v_city.wood < 12 or v_city.stone < 8 then raise exception 'Для исследования нужно 12 древесины и 8 камня'; end if;
    update public.city_state set wood=wood-12, stone=stone-8, knowledge=knowledge+5, updated_at=now() where id=1;
    v_message := v_name || ' внёс вклад в исследования (+5 знаний).';
  elsif p_action='build_house' then
    if v_city.wood < 25 or v_city.stone < 15 then raise exception 'Для дома нужно 25 древесины и 15 камня'; end if;
    update public.city_state set wood=wood-25, stone=stone-15, houses=houses+1, population=population+5, updated_at=now() where id=1;
    v_message := v_name || ' построил жилой дом. Население выросло на 5.';
  elsif p_action='build_library' then
    if v_city.wood < 35 or v_city.stone < 20 then raise exception 'Для библиотеки нужно 35 древесины и 20 камня'; end if;
    update public.city_state set wood=wood-35, stone=stone-20, libraries=libraries+1, knowledge=knowledge+10, updated_at=now() where id=1;
    v_message := v_name || ' построил библиотеку. Город получил 10 знаний.';
  elsif p_action='build_workshop' then
    if v_city.wood < 30 or v_city.stone < 25 then raise exception 'Для мастерской нужно 30 древесины и 25 камня'; end if;
    update public.city_state set wood=wood-30, stone=stone-25, workshops=workshops+1, updated_at=now() where id=1;
    v_message := v_name || ' построил мастерскую.';
  end if;

  update public.city_action_cooldowns set last_action_at=clock_timestamp() where telegram_id=p_telegram_id;
  update public.city_state set level=1+floor(knowledge/50.0)::integer, updated_at=now() where id=1;

  insert into public.city_contributions(telegram_id,display_name,wood_gathered,stone_gathered,knowledge_added,buildings_built,total_actions,updated_at)
  values(
    p_telegram_id,v_name,
    case when p_action='gather_wood' then 12 else 0 end,
    case when p_action='gather_stone' then 8 else 0 end,
    case when p_action='research' then 5 when p_action='build_library' then 10 else 0 end,
    case when p_action in ('build_house','build_library','build_workshop') then 1 else 0 end,
    1,now()
  )
  on conflict (telegram_id) do update set
    display_name=excluded.display_name,
    wood_gathered=public.city_contributions.wood_gathered+excluded.wood_gathered,
    stone_gathered=public.city_contributions.stone_gathered+excluded.stone_gathered,
    knowledge_added=public.city_contributions.knowledge_added+excluded.knowledge_added,
    buildings_built=public.city_contributions.buildings_built+excluded.buildings_built,
    total_actions=public.city_contributions.total_actions+1,
    updated_at=now();

  insert into public.city_daily_progress(telegram_id,task_date,gather_actions,buildings_built,research_actions,updated_at)
  values(
    p_telegram_id,v_today,
    case when p_action in ('gather_wood','gather_stone') then 1 else 0 end,
    case when p_action in ('build_house','build_library','build_workshop') then 1 else 0 end,
    case when p_action='research' then 1 else 0 end,
    now()
  )
  on conflict (telegram_id,task_date) do update set
    gather_actions=public.city_daily_progress.gather_actions+excluded.gather_actions,
    buildings_built=public.city_daily_progress.buildings_built+excluded.buildings_built,
    research_actions=public.city_daily_progress.research_actions+excluded.research_actions,
    updated_at=now();

  insert into public.city_events(display_name,action,message)
  values(v_name,p_action,v_message);
  select * into v_city from public.city_state where id=1;
  return to_jsonb(v_city);
end;
$$;
revoke all on function public.city_action(bigint,text,text) from public, anon, authenticated;
grant execute on function public.city_action(bigint,text,text) to service_role;

create or replace function public.claim_city_daily_task(
  p_telegram_id bigint,
  p_display_name text,
  p_task_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_progress public.city_daily_progress%rowtype;
  v_city public.city_state%rowtype;
  v_name text := coalesce(nullif(left(p_display_name,40),''),'Житель');
  v_today date := (now() at time zone 'utc')::date;
  v_reward text;
begin
  if p_telegram_id is null or p_telegram_id <= 0
     or p_task_key not in ('gather','builder','scholar') then
    raise exception 'Некорректное ежедневное поручение';
  end if;
  insert into public.city_daily_progress(telegram_id,task_date)
  values(p_telegram_id,v_today)
  on conflict (telegram_id,task_date) do nothing;
  select * into v_progress from public.city_daily_progress
  where telegram_id=p_telegram_id and task_date=v_today for update;

  if p_task_key='gather' then
    if v_progress.gather_actions < 3 then raise exception 'Сначала выполни 3 действия по добыче ресурсов'; end if;
    if v_progress.claimed_gather then raise exception 'Награда за это поручение уже получена'; end if;
    update public.city_daily_progress set claimed_gather=true,updated_at=now()
      where telegram_id=p_telegram_id and task_date=v_today;
    update public.city_state set wood=wood+20,updated_at=now() where id=1;
    update public.city_contributions set reputation=reputation+10,updated_at=now() where telegram_id=p_telegram_id;
    v_reward := 'Город получил 20 древесины, твоя репутация выросла на 10.';
  elsif p_task_key='builder' then
    if v_progress.buildings_built < 1 then raise exception 'Сначала построй одно здание'; end if;
    if v_progress.claimed_builder then raise exception 'Награда за это поручение уже получена'; end if;
    update public.city_daily_progress set claimed_builder=true,updated_at=now()
      where telegram_id=p_telegram_id and task_date=v_today;
    update public.city_state set stone=stone+15,updated_at=now() where id=1;
    update public.city_contributions set reputation=reputation+15,updated_at=now() where telegram_id=p_telegram_id;
    v_reward := 'Город получил 15 камня, твоя репутация выросла на 15.';
  else
    if v_progress.research_actions < 2 then raise exception 'Сначала проведи 2 исследования'; end if;
    if v_progress.claimed_scholar then raise exception 'Награда за это поручение уже получена'; end if;
    update public.city_daily_progress set claimed_scholar=true,updated_at=now()
      where telegram_id=p_telegram_id and task_date=v_today;
    update public.city_state set knowledge=knowledge+15,level=1+floor((knowledge+15)/50.0)::integer,updated_at=now() where id=1;
    update public.city_contributions set reputation=reputation+15,updated_at=now() where telegram_id=p_telegram_id;
    v_reward := 'Город получил 15 знаний, твоя репутация выросла на 15.';
  end if;
  insert into public.city_events(display_name,action,message)
  values(v_name,'daily_'||p_task_key,v_name||' выполнил ежедневное поручение. '||v_reward);
  select * into v_city from public.city_state where id=1;
  return to_jsonb(v_city);
end;
$$;
revoke all on function public.claim_city_daily_task(bigint,text,text) from public, anon, authenticated;
grant execute on function public.claim_city_daily_task(bigint,text,text) to service_role;
