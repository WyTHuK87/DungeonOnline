# DungeonOnline

Persistent 2D dungeon crawler as a Telegram Mini App. The repository contains the complete web client and managed-backend schema. No VPS or self-hosted game server is required.

## Stack

- Phaser 3 + TypeScript web client.
- Supabase Auth, Postgres and Realtime for managed multiplayer state.
- GitHub Actions for type checks, tests and GitHub Pages deployment.
- Telegram Web Apps SDK for Telegram integration.

The game uses Supabase directly from the client with Row Level Security. Never expose a Supabase service-role key or Telegram bot token in frontend code. A Supabase project is required for shared online worlds; without its public URL and anon key the client runs in offline demo mode.

## Setup

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the Supabase SQL Editor.
3. Set GitHub repository variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
4. Enable GitHub Pages with **GitHub Actions** as the source.
5. Push to `main`; the workflow builds and deploys the client.

## Local development

```sh
npm install
npm run dev
npm run typecheck
npm run build
```

Telegram bot setup is intentionally separate from the client: create a bot with BotFather and set its Mini App URL to the deployed Pages URL. Do not commit bot tokens.


## Player accounts and cloud saves

The client includes email/password registration and login through Supabase Auth. Character position and health are stored in `public.character_saves`; row-level security restricts each account to its own save. Local browser storage remains as a fallback/cache.

After updating this repository, run the **full** `supabase/schema.sql` in the Supabase SQL Editor to create the character-save table and policies. In Supabase Authentication settings, enable Email sign-ups and choose whether email confirmation is required. Do not disable RLS or add public write policies to `character_saves`.

The current save stores position and health only. Combat progression, inventory, and authoritative anti-cheat validation are not yet persisted/server-enforced.
