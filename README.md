# nolynch

**Async forum mafia with a real-time game engine.** Day/night phases run on
timers over hours or days (forum pacing), but the game is fully automated and
interactive like mafia.gg — clean voting UI, live chat, presence, and instant
push over websockets when people *are* online.

## Why it's built this way

Async games are **idle ~99% of the time**, so "many concurrent games" is a
high-cardinality, low-throughput problem — not a CPU one. The architecture
reflects that:

- **Pure, deterministic engine** (`packages/engine`) — `command → events → state`.
  Zero IO, no clock (time is passed in). Roles and setups are *data*, so adding
  content is declarative. Fully unit-tested.
- **Event-sourced Postgres** — the append-only `game_events` log is the source
  of truth; state is derived by replay. Full history, replays, and stats come
  for free. A denormalized `games` row keeps listing + scheduling cheap.
- **Durable scheduler** — phase deadlines live in the DB, not memory, so games
  survive restarts and cost nothing while idle.
- **Per-viewer fan-out** — websockets push a *personalized* view (hidden roles
  stay hidden) only to connected players. Idle games hold no connections.

```
packages/engine  pure rules engine (roles, phases, resolution, win conditions)
apps/server      Fastify + pg: event log, scheduler, auth, REST + ws fan-out
apps/web         React + Vite: lobby, game room, voting, chat, profiles
```

## Run it locally

Requires Node 20+ and Docker.

```bash
npm install
npm run db:up                 # Postgres in Docker
npm run dev -w @nolynch/server   # API + scheduler on :4000 (auto-migrates)
npm run dev -w @nolynch/web      # UI on :5173 (proxies /api + /ws)
```

Open http://localhost:5173, register, and create a game.

### Playtest solo with bots

You don't need 5 real people. In the lobby of any game, click **🤖 Fill with
bots** — it adds mock players that then take random legal actions on their own
(vote, night abilities), driven in-process by the game's event bus.

For scripted/automated runs there's also a CLI:

```bash
# 1. In the UI: register, create a game, copy its id from the URL (/game/<id>)
# 2. Add 4 bots to your game, then click Start in the UI and play your seat:
npm run bots -w @nolynch/server -- --game <id> --count 4 --chat

# Or run a fully-automated game with no human, fast phases, to watch it resolve:
npm run bots -w @nolynch/server -- --create --start --count 5 --day 8 --night 8
```

Flags: `--game <id>` | `--create` | `--count N` | `--start` | `--chat` |
`--quiet` | `--day <s>` `--night <s>` (phase lengths when `--create`ing).

### Tests

```bash
npm test -w @nolynch/engine   # engine unit tests
```

## The game (MVP)

Classic setup: **Mafia** hidden among **Town**, with a **Cop** (investigate) and
**Doctor** (protect). Plurality day vote (ties = no-lynch); simultaneous night
resolution (protect → kill → investigate). Town wins when all Mafia die; Mafia
wins on reaching parity.

## Extending it

- **New role**: add a `RoleDef` in `packages/engine/src/roles/definitions.ts`
  with a priority-ordered `nightAbility` resolver; reference it from a setup.
- **New setup**: add a `Setup` in `packages/engine/src/setups.ts` mapping player
  count → role ids.

The engine stays closed for modification, open for extension — content lives in
registries, and the server/UI render it generically from `/roles` and `/setups`.
