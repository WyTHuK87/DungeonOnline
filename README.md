# DungeonOnline

Telegram Mini App: 2D dungeon crawler built with Phaser 3 + TypeScript, Supabase Realtime and Supabase Edge Functions. No self-managed VPS is required.

## Player identity and cloud saves

Players are identified automatically from Telegram Mini App `initData`. The visible name uses the Telegram username (or first name if no username is set); the stable Telegram numeric user ID is used as the database key because usernames can be changed.

The browser never writes player records directly. The `telegram-player` Supabase Edge Function verifies Telegram's signed `initData` using the bot token and performs cloud save/load with the service-role key. These secrets must exist only in Supabase/GitHub Actions secrets, never in frontend code.

## Setup

1. Run the full `supabase/schema.sql` in Supabase SQL Editor.
2. In GitHub repository Settings -> Secrets and variables -> Actions, add two **Repository secrets**:
   - `SUPABASE_ACCESS_TOKEN` (Supabase account access token)
   - `TELEGRAM_BOT_TOKEN` (token of the game's Telegram bot from BotFather)
3. Run the **Deploy Telegram backend** workflow once. It stores the bot token in Supabase secrets and deploys the Edge Function. Supabase supplies its service-role key to the function at runtime; it is not placed in GitHub or browser code.
5. In BotFather, configure the Mini App URL as `https://wythuk87.github.io/DungeonOnline/`.

The first time a player opens the game inside Telegram, the app verifies the Telegram identity and loads or creates the save automatically. No email, password, or manual registration.

## Development

```sh
npm install
npm run dev
npm run typecheck
npm run build
```

Outside Telegram the game runs in guest/local mode; cloud identity and cloud saves require opening it through the bot's Mini App.


## Эверград — текущая игровая версия

Игра работает как асинхронная общая стратегия внутри Telegram Mini App. Игроки не обязаны находиться онлайн одновременно: действия записываются в Supabase, а остальные жители получают обновления через Realtime.

### Игровой цикл
- Добыча древесины и камня для общего хранилища.
- Исследования и строительство жилых домов, библиотек и мастерских.
- Уровень города растёт вместе с общим запасом знаний.
- Общие цели города показывают прогресс крупных этапов развития.
- Ежедневные поручения дают городу ресурсы, а игроку — репутацию.
- Личные достижения открываются за накопленный вклад.
- Рейтинг жителей учитывает репутацию и активность.
- Летопись сохраняет действия игроков и награды.

### Ежедневные поручения
- Снабжение города: 3 действия по добыче ресурсов → 20 древесины городу и 10 репутации.
- Новый дом: построить любое здание → 15 камня городу и 15 репутации.
- День открытий: 2 исследования → 15 знаний городу и 15 репутации.

Поручения обновляются по UTC-дате. Прогресс и факт получения каждой награды хранятся на сервере. Повторно забрать одну награду за день нельзя.

### Безопасность и данные
- Telegram initData проверяется на сервере по подписи бота.
- Числовые Telegram ID не отправляются в рейтинг или клиентский ответ.
- Секретный ключ service_role остаётся только на сервере.
- Таблица ежедневного прогресса закрыта RLS и доступна только серверной роли.
- Экономические действия и получение наград выполняются атомарными PostgreSQL-функциями.
- Для запуска общей игры используется Telegram Mini App; вне Telegram доступен только гостевой просмотр интерфейса.

### Обновление базы
Новая миграция: supabase/migrations/20270101000000_city_daily_missions.sql.
Она добавляет репутацию, ежедневный прогресс, обновляет обработчик действий города и добавляет серверную функцию получения наград.
