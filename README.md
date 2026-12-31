# DungeonOnline

A persistent 2D multiplayer dungeon crawler delivered as a Telegram Mini App.

## Project status

The repository is initialized. The first implementation milestone is the playable vertical slice: Telegram-aware web client, authoritative WebSocket game server, shared protocol, and automated checks.

## Architecture

- `client/`: Phaser 3 + TypeScript Telegram Mini App.
- `server/`: Node.js + TypeScript authoritative game server.
- `bot/`: Telegram bot entry point and Mini App launch integration.
- `shared/`: shared protocol and domain types.
- `database/`: PostgreSQL schema and migrations.
- `.github/workflows/`: CI checks.

## Development

Requirements: Node.js 22+ and npm 10+.

```sh
npm install
npm run typecheck
npm test
```

Run the client and server in separate terminals with `npm run dev:client` and `npm run dev:server`.

## Security model

The server is authoritative for player positions, health, combat, loot, and inventory. The client sends input intents only; it never decides game outcomes.
