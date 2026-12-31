import { createClient } from '@supabase/supabase-js';
import './style.css';

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;
const SUPABASE_URL = env.VITE_SUPABASE_URL || 'https://qsasjcaeuqehrnvmtntw.supabase.co';
const SUPABASE_KEY = env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_SDSPoD8bd3OoqL2VopAR9g_Lz37JIN1';
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

type City = {
  city_name: string;
  wood: number;
  stone: number;
  knowledge: number;
  population: number;
  houses: number;
  libraries: number;
  workshops: number;
  level: number;
  updated_at: string;
};
type CityEvent = { id: number; display_name: string; action: string; message: string; created_at: string };
type Contribution = { display_name?: string; wood_gathered: number; stone_gathered: number; knowledge_added: number; buildings_built: number; total_actions: number; reputation?: number };
type OnlinePlayer = { display_name: string; activity: string; last_seen: string };
type DailyProgress = { gather_actions: number; buildings_built: number; research_actions: number; claimed_gather: boolean; claimed_builder: boolean; claimed_scholar: boolean };
type TelegramUser = { id: number; username?: string; first_name?: string };
type TelegramWebApp = {
  initData: string;
  initDataUnsafe: { user?: TelegramUser };
  ready(): void;
  expand(): void;
};
declare global { interface Window { Telegram?: { WebApp?: TelegramWebApp } } }

const app = window.Telegram?.WebApp;
const initData = app?.initData ?? '';
const telegramUser = app?.initDataUnsafe.user;
let displayName = telegramUser?.username ? '@' + telegramUser.username : (telegramUser?.first_name || 'Житель');
let currentCity: City | null = null;
let currentDaily: DailyProgress | null = null;
let busy = false;
let currentActivity = 'Осматривает город';
let selectedDistrict = 'forest';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const status = (message: string, error = false) => {
  const node = $('#notice');
  if (node) {
    node.textContent = message;
    node.classList.toggle('error', error);
  }
};

function setText(id: string, value: string | number) {
  const node = document.getElementById(id);
  if (node) node.textContent = String(value);
}

function updateActionButtons(city: City) {
  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
    const woodCost = Number(button.dataset.wood || 0);
    const stoneCost = Number(button.dataset.stone || 0);
    const enough = city.wood >= woodCost && city.stone >= stoneCost;
    button.disabled = !initData || !enough || busy;
    button.title = !initData
      ? 'Доступно в Telegram'
      : enough ? 'Действие доступно' : 'Недостаточно ресурсов города';
  });
}


const districts = {
  forest: { number: '01', title: 'Старый лес', description: 'Густой лес снабжает город древесиной. Отправляйся за припасами для будущих построек.', action: 'gather_wood', button: 'Отправиться за древесиной' },
  quarry: { number: '02', title: 'Северная каменоломня', description: 'Здесь добывают камень для домов и мастерских. Каждый запас приближает новый квартал.', action: 'gather_stone', button: 'Добыть камень' },
  square: { number: '03', title: 'Главная площадь', description: 'Сердце города растёт вместе с его жителями. Построй новый дом и расширь площадь.', action: 'build_house', button: 'Построить жилой дом' },
  academy: { number: '04', title: 'Квартал знаний', description: 'Библиотеки хранят открытия жителей. Здесь можно изучать новое и поднимать уровень Эверграда.', action: 'research', button: 'Начать исследование' }
} as const;

function selectDistrict(key: keyof typeof districts) {
  selectedDistrict = key;
  const district = districts[key];
  document.querySelectorAll<HTMLButtonElement>('[data-district]').forEach(tile => {
    tile.classList.toggle('selected', tile.dataset.district === key);
    tile.setAttribute('aria-pressed', tile.dataset.district === key ? 'true' : 'false');
  });
  setText('district-kicker', 'РАЙОН · ' + district.number);
  setText('district-title', district.title);
  setText('district-description', district.description);
  const action = $('#district-action') as HTMLButtonElement | null;
  if (action) {
    action.textContent = district.button;
    action.dataset.action = district.action;
    const cost = district.action === 'build_house' ? [25,15] : district.action === 'research' ? [12,8] : [0,0];
    action.disabled = !initData || busy || (currentCity !== null && (currentCity.wood < cost[0] || currentCity.stone < cost[1]));
  }
}

function renderDistricts(city: City) {
  setText('district-forest-count', city.wood + ' ед. древесины');
  setText('district-houses-count', city.houses + ' домов');
  setText('district-libraries-count', city.libraries + ' библиотек');
  selectDistrict(selectedDistrict as keyof typeof districts);
}

function renderCity(city: City) {
  const previous = currentCity;
  currentCity = city;
  for (const [id, value] of Object.entries({ wood: city.wood, stone: city.stone, knowledge: city.knowledge, population: city.population })) {
    const node = document.getElementById(id);
    if (node && previous && Number(previous[id as keyof City]) !== value) {
      node.classList.remove('bump');
      void node.offsetWidth;
      node.classList.add('bump');
      window.setTimeout(() => node.classList.remove('bump'), 500);
    }
  }
  updateActionButtons(city);
  renderCityGoals(city);
  renderDistricts(city);
  setText('city-name', city.city_name);
  setText('city-level', city.level);
  setText('wood', city.wood);
  setText('stone', city.stone);
  setText('knowledge', city.knowledge);
  setText('population', city.population);
  setText('houses', city.houses);
  setText('libraries', city.libraries);
  setText('workshops', city.workshops);
  const progress = city.knowledge % 50;
  const bar = $('#research-progress');
  if (bar) bar.style.width = (progress / 50 * 100) + '%';
  setText('research-label', progress + ' / 50 знаний до следующего уровня');
}

function renderCityGoals(city: City) {
  const goals = [
    { key: 'level', current: city.knowledge, target: 50, label: 'goal-level' },
    { key: 'houses', current: city.houses, target: 3, label: 'goal-houses' },
    { key: 'libraries', current: city.libraries, target: 2, label: 'goal-libraries' }
  ];
  for (const goal of goals) {
    const progress = Math.min(100, Math.round(goal.current / goal.target * 100));
    const bar = document.getElementById(goal.label + '-bar');
    if (bar) bar.style.width = progress + '%';
    setText(goal.label + '-value', goal.current + ' / ' + goal.target);
    setText(goal.label + '-status', goal.current >= goal.target ? 'Цель достигнута · спасибо всем жителям' : 'Общий прогресс: ' + progress + '%');
    const card = bar?.closest('.goal-card');
    card?.classList.toggle('completed', goal.current >= goal.target);
  }
}

function renderOnline(players: OnlinePlayer[]) {
  const list = $('#online-list');
  if (!list) return;
  setText('online-count', players.length + (players.length === 1 ? ' игрок' : players.length >= 2 && players.length <= 4 ? ' игрока' : ' игроков'));
  list.replaceChildren();
  if (!players.length) {
    const empty = document.createElement('span');
    empty.className = 'online-empty';
    empty.textContent = 'Пока город просыпается…';
    list.append(empty);
    return;
  }
  for (const player of players) {
    const item = document.createElement('div');
    item.className = 'online-player';
    const avatar = document.createElement('span');
    avatar.className = 'online-avatar';
    avatar.textContent = (player.display_name.replace(/^@/, '').trim()[0] || 'Ж').toLocaleUpperCase('ru-RU');
    const copy = document.createElement('span');
    copy.className = 'online-player-copy';
    const name = document.createElement('b');
    name.textContent = player.display_name;
    const activity = document.createElement('small');
    activity.textContent = player.activity;
    copy.append(name, activity);
    item.append(avatar, copy);
    list.append(item);
  }
}

function renderLeaderboard(entries: Contribution[]) {
  const list = $('#leaderboard-list');
  if (!list) return;
  list.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Пока никто не внёс вклад. Таблица начнёт заполняться после первых действий.';
    list.append(empty);
    return;
  }
  entries.forEach((entry, index) => {
    const row = document.createElement('div');
    row.className = 'leader-row';
    const rank = document.createElement('span');
    rank.className = 'leader-rank';
    rank.textContent = String(index + 1).padStart(2, '0');
    const identity = document.createElement('div');
    identity.className = 'leader-identity';
    const name = document.createElement('b');
    name.textContent = entry.display_name || 'Житель';
    const detail = document.createElement('small');
    detail.textContent = (entry.reputation ?? 0) + ' репутации · ' + entry.total_actions + ' действий';
    identity.append(name, detail);
    const score = document.createElement('strong');
    score.textContent = String(entry.total_actions);
    row.append(rank, identity, score);
    list.append(row);
  });
}

function renderPersonalStats(personal: Contribution | null) {
  setText('personal-actions', personal?.total_actions ?? 0);
  setText('personal-buildings', personal?.buildings_built ?? 0);
  setText('personal-reputation', personal?.reputation ?? 0);
  setText('profile-reputation', personal?.reputation ?? 0);
  renderAchievements(personal);
}

function renderAchievements(personal: Contribution | null) {
  const list = $('#achievement-list');
  if (!list) return;
  const stats = personal ?? { wood_gathered: 0, stone_gathered: 0, knowledge_added: 0, buildings_built: 0, total_actions: 0, reputation: 0 };
  const items = [
    { icon: '✦', title: 'Первый вклад', detail: 'Совершить первое действие', unlocked: stats.total_actions >= 1 },
    { icon: '♧', title: 'Хранитель леса', detail: 'Добыть 100 древесины', unlocked: stats.wood_gathered >= 100 },
    { icon: '⬡', title: 'Мастер камня', detail: 'Добыть 80 камня', unlocked: stats.stone_gathered >= 80 },
    { icon: '⌂', title: 'Архитектор', detail: 'Построить 5 зданий', unlocked: stats.buildings_built >= 5 },
    { icon: '✧', title: 'Учёный', detail: 'Принести городу 50 знаний', unlocked: stats.knowledge_added >= 50 }
  ];
  list.replaceChildren();
  for (const achievement of items) {
    const row = document.createElement('div');
    row.className = 'achievement-row' + (achievement.unlocked ? ' unlocked' : '');
    const icon = document.createElement('span');
    icon.className = 'achievement-icon';
    icon.textContent = achievement.icon;
    const copy = document.createElement('div');
    copy.className = 'achievement-copy';
    const title = document.createElement('b');
    title.textContent = achievement.title;
    const detail = document.createElement('small');
    detail.textContent = achievement.detail;
    copy.append(title, detail);
    const state = document.createElement('span');
    state.className = 'achievement-state';
    state.textContent = achievement.unlocked ? 'ОТКРЫТО' : 'ЗАКРЫТО';
    row.append(icon, copy, state);
    list.append(row);
  }
}

function renderDailyTasks(daily: DailyProgress) {
  currentDaily = daily;
  const list = $('#daily-task-list');
  if (!list) return;
  const tasks = [
    { key: 'gather', icon: '♧', title: 'Снабжение города', detail: 'Выполни 3 действия по добыче ресурсов', current: daily.gather_actions, target: 3, claimed: daily.claimed_gather, reward: '+20 древесины · +10 репутации' },
    { key: 'builder', icon: '⌂', title: 'Новый дом', detail: 'Построй любое одно здание', current: daily.buildings_built, target: 1, claimed: daily.claimed_builder, reward: '+15 камня · +15 репутации' },
    { key: 'scholar', icon: '✧', title: 'День открытий', detail: 'Проведи 2 исследования', current: daily.research_actions, target: 2, claimed: daily.claimed_scholar, reward: '+15 знаний · +15 репутации' }
  ];
  list.replaceChildren();
  for (const task of tasks) {
    const ready = task.current >= task.target;
    const row = document.createElement('article');
    row.className = 'daily-task' + (task.claimed ? ' claimed' : ready ? ' ready' : '');
    const symbol = document.createElement('span');
    symbol.className = 'daily-task-icon';
    symbol.textContent = task.icon;
    const content = document.createElement('div');
    content.className = 'daily-task-content';
    const title = document.createElement('b');
    title.textContent = task.title;
    const description = document.createElement('small');
    description.textContent = task.detail;
    const progress = document.createElement('div');
    progress.className = 'daily-task-progress';
    const track = document.createElement('div');
    track.className = 'daily-task-track';
    const fill = document.createElement('i');
    fill.style.width = Math.min(100, task.current / task.target * 100) + '%';
    track.append(fill);
    const count = document.createElement('small');
    count.className = 'daily-task-count';
    count.textContent = Math.min(task.current, task.target) + ' / ' + task.target;
    progress.append(track, count);
    const reward = document.createElement('small');
    reward.className = 'daily-task-reward';
    reward.textContent = task.reward;
    content.append(title, description, progress, reward);
    const button = document.createElement('button');
    button.className = 'claim-button';
    button.dataset.claim = task.key;
    button.disabled = !initData || !ready || task.claimed || busy;
    button.textContent = task.claimed ? 'Получено' : ready ? 'Забрать' : 'Выполняется';
    row.append(symbol, content, button);
    list.append(row);
  }
}

function renderEvents(events: CityEvent[]) {
  const list = $('#activity-list');
  if (!list) return;
  list.replaceChildren();
  if (!events.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Город ждёт первых жителей. Твоя история может стать первой.';
    list.append(empty);
    return;
  }
  for (const event of events) {
    const item = document.createElement('article');
    item.className = 'activity-item';
    const message = document.createElement('p');
    message.textContent = event.message;
    const meta = document.createElement('small');
    meta.textContent = new Date(event.created_at).toLocaleString('ru-RU', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    });
    item.append(message, meta);
    list.append(item);
  }
}

async function request<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.functions.invoke('telegram-player', {
    body: { initData, action, ...extra }
  });
  if (error) {
    const payload = (error as Error & { context?: { json?: () => Promise<{ error?: string }> } }).context;
    let message = error.message;
    try {
      const body = await payload?.json?.();
      if (body?.error) message = body.error;
    } catch { /* Use the SDK error message. */ }
    throw new Error(message);
  }
  if (!data) throw new Error('Сервер не вернул ответ');
  return data as T;
}

async function updatePresence(activity = currentActivity) {
  if (!initData) return;
  try {
    const result = await request<{ online: OnlinePlayer[] }>('presence', { activity });
    renderOnline(result.online ?? []);
  } catch {
    // Presence is supplementary; heartbeat failures must not block city play.
  }
}

async function loadCity(showNotice = false) {
  try {
    const result = await request<{ city: City; events: CityEvent[]; leaders: Contribution[]; personal: Contribution | null; daily: DailyProgress; online: OnlinePlayer[] }>('city-load');
    renderCity(result.city);
    renderEvents(result.events);
    renderLeaderboard(result.leaders);
    renderPersonalStats(result.personal);
    renderDailyTasks(result.daily);
    renderOnline(result.online ?? []);
    if (showNotice) status('Общий мир синхронизирован');
  } catch (error) {
    status(error instanceof Error ? error.message : 'Не удалось загрузить город', true);
  }
}

const actionLabels: Record<string, string> = {
  gather_wood: 'Собрать древесину',
  gather_stone: 'Добыть камень',
  research: 'Провести исследование',
  build_house: 'Построить дом',
  build_library: 'Построить библиотеку',
  build_workshop: 'Построить мастерскую'
};

async function performAction(action: string) {
  if (busy || !initData) return;
  busy = true;
  currentActivity = ({ gather_wood: 'Собирает древесину', gather_stone: 'Добывает камень', research: 'Изучает знания', build_house: 'Строит дом', build_library: 'Строит библиотеку', build_workshop: 'Строит мастерскую' } as Record<string,string>)[action] || 'В городе';
  void updatePresence(currentActivity);
  document.querySelector(`[data-action="${action}"]`)?.closest('.action-card')?.classList.add('working');
  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => button.disabled = true);
  status('Вносим изменения в общий город…');
  try {
    const result = await request<{ ok: boolean; city: City }>('city-action', { cityAction: action });
    renderCity(result.city);
    await loadCity();
    status('Город обновлён: ' + actionLabels[action]);
  } catch (error) {
    status(error instanceof Error ? error.message : 'Действие не выполнено', true);
  } finally {
    busy = false;
    if (currentCity) { updateActionButtons(currentCity); renderDistricts(currentCity); }
    if (currentDaily) renderDailyTasks(currentDaily);
    window.setTimeout(() => { currentActivity = 'Осматривает город'; void updatePresence(currentActivity); }, 8000);
    document.querySelector(`[data-action="${action}"]`)?.closest('.action-card')?.classList.remove('working');
  }
}

if (app && initData) {
  app.ready();
  app.expand();
  setText('player-name', displayName);
  status('Подключаемся к общему миру…');
} else {
  setText('player-name', 'Гость');
  setText('connection', 'ГОСТЕВОЙ РЕЖИМ');
  status('Открой игру через Telegram, чтобы подключиться к общему городу', true);
  renderDailyTasks({ gather_actions: 0, buildings_built: 0, research_actions: 0, claimed_gather: false, claimed_builder: false, claimed_scholar: false });
  renderAchievements(null);
  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => button.disabled = true);
}

document.addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const district = target.closest<HTMLButtonElement>('[data-district]');
  if (district?.dataset.district && district.dataset.district in districts) {
    selectDistrict(district.dataset.district as keyof typeof districts);
    return;
  }
  const action = target.closest<HTMLButtonElement>('[data-action]');
  if (action && !action.disabled) void performAction(action.dataset.action || '');
});

$('#daily-task-list')?.addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const button = target.closest<HTMLButtonElement>('[data-claim]');
  if (button?.dataset.claim) void claimDailyTask(button.dataset.claim);
});

async function claimDailyTask(taskKey: string) {
  if (busy || !initData) return;
  busy = true;
  currentActivity = 'Выполняет поручение';
  void updatePresence(currentActivity);
  status('Получаем награду за поручение…');
  try {
    await request<{ ok: boolean; city: City }>('claim-daily', { cityAction: taskKey });
    await loadCity();
    status('Награда получена. Город стал немного богаче!');
  } catch (error) {
    status(error instanceof Error ? error.message : 'Не удалось получить награду', true);
  } finally {
    busy = false;
    currentActivity = 'Осматривает город';
    void updatePresence(currentActivity);
    await loadCity();
  }
}

$('#refresh')?.addEventListener('click', () => void loadCity(true));

if (initData) {
  void loadCity();
  void updatePresence(currentActivity);
  window.setInterval(() => { void updatePresence(currentActivity); }, 20000);
  db.channel('evergrad-city')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'city_events' }, () => {
      void loadCity();
    })
    .subscribe((state) => {
      if (state === 'SUBSCRIBED') setText('connection', 'ОБЩИЙ МИР · LIVE');
      else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') setText('connection', 'ПЕРЕПОДКЛЮЧЕНИЕ…');
    });
}
