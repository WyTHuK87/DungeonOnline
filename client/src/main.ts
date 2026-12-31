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
let busy = false;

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

function renderCity(city: City) {
  currentCity = city;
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

async function loadCity(showNotice = false) {
  try {
    const result = await request<{ city: City; events: CityEvent[] }>('city-load');
    renderCity(result.city);
    renderEvents(result.events);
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
    document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => button.disabled = !initData);
  }
}

if (app && initData) {
  app.ready();
  app.expand();
  setText('player-name', displayName);
  status('Подключаемся к общему миру…');
} else {
  setText('player-name', 'Гость');
  status('Открой игру через Telegram, чтобы вносить изменения в общий город', true);
  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => button.disabled = true);
}

document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
  button.addEventListener('click', () => void performAction(button.dataset.action || ''));
});

$('#refresh')?.addEventListener('click', () => void loadCity(true));

void loadCity();
db.channel('evergrad-city')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'city_events' }, () => {
    void loadCity();
  })
  .subscribe((state) => {
    if (state === 'SUBSCRIBED') setText('connection', 'ОБЩИЙ МИР · LIVE');
    else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') setText('connection', 'ПЕРЕПОДКЛЮЧЕНИЕ…');
  });
