/**
 * Bot runner — fills a game with mock players that take random legal actions,
 * so you can playtest solo. Bots talk to the server over HTTP, exactly like a
 * real client, so this also exercises the full request path.
 *
 * Usage (server must be running):
 *   npm run bots -w @nolynch/server -- --game <id> --count 4
 *   npm run bots -w @nolynch/server -- --create --count 5 --start   # fully auto
 *
 * Flags:
 *   --game <id>   target an existing (lobby) game — e.g. one you made in the UI
 *   --create      create a fresh game instead (prints the id + URL)
 *   --count <n>   number of bots to add (default 4)
 *   --start       let a bot press Start once enough players have joined
 *   --chat        bots post the occasional message
 *   --quiet       only log phase changes and deaths
 */

const BASE = process.env.BOTS_BASE ?? "http://localhost:4000";
const WEB = process.env.BOTS_WEB ?? "http://localhost:5173";

interface Args {
  game?: string;
  create: boolean;
  count: number;
  start: boolean;
  chat: boolean;
  quiet: boolean;
  day: number;
  night: number;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { create: false, count: 4, start: false, chat: false, quiet: false, day: 60, night: 45 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--game") a.game = argv[++i];
    else if (arg === "--create") a.create = true;
    else if (arg === "--count") a.count = Number(argv[++i]);
    else if (arg === "--start") a.start = true;
    else if (arg === "--chat") a.chat = true;
    else if (arg === "--quiet") a.quiet = true;
    else if (arg === "--day") a.day = Number(argv[++i]);
    else if (arg === "--night") a.night = Number(argv[++i]);
  }
  return a;
}

async function api(path: string, opts: { token?: string; method?: string; body?: unknown } = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method ?? "GET",
    headers: {
      "content-type": "application/json",
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: json as any };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pick = (xs: any[]): any => xs[Math.floor(Math.random() * xs.length)];

const BOT_NAMES = [
  "Aria", "Boyd", "Cleo", "Dex", "Esme", "Fox", "Greer", "Hale",
  "Iris", "Jax", "Kira", "Lor", "Mara", "Nyx", "Orin", "Pia",
];
const CHATTER = [
  "anyone got a read?", "that vote feels off", "i'm town btw", "watching quietly",
  "who's sus?", "n1 was quiet", "let's not mislynch", "i trust the cop claim",
];

interface Bot {
  username: string;
  token: string;
  seatId?: string;
  /** key "phase:day" of the last phase this bot acted in */
  lastActed?: string;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (...m: unknown[]) => console.log(...m);

  // Register bots.
  const suffix = Date.now().toString(36);
  const bots: Bot[] = [];
  for (let i = 0; i < args.count; i++) {
    const username = `bot_${suffix}_${BOT_NAMES[i % BOT_NAMES.length]}`.toLowerCase();
    const r = await api("/auth/register", { method: "POST", body: { username, password: "botpassword" } });
    if (!r.json.token) throw new Error(`failed to register ${username}: ${r.json.error}`);
    bots.push({ username, token: r.json.token });
  }
  log(`✓ spun up ${bots.length} bots`);

  // Resolve the target game.
  let gameId = args.game;
  if (args.create) {
    const creator = bots[0]!;
    const c = await api("/games", {
      token: creator.token,
      method: "POST",
      body: { name: `Bot Game ${suffix}`, dayLengthSeconds: args.day, nightLengthSeconds: args.night },
    });
    gameId = c.json.id;
    log(`✓ created game ${gameId}`);
  }
  if (!gameId) {
    console.error("Provide --game <id> (e.g. a game you created in the UI) or --create.");
    process.exit(1);
  }
  log(`▶ ${WEB}/game/${gameId}`);

  // Everyone joins (the --create creator already joined; that's fine, join is
  // idempotent-rejected and we ignore the dup error).
  for (const bot of bots) {
    const r = await api(`/games/${gameId}/join`, { token: bot.token, method: "POST" });
    if (r.status !== 200 && !args.quiet) log(`  ${bot.username}: ${r.json.error ?? "joined"}`);
  }
  log(`✓ bots joined — open the link above, join the empty seat, and Start.`);

  // Optionally let a bot start once the table is full enough.
  if (args.start) {
    const s = await api(`/games/${gameId}/start`, { token: bots[0]!.token, method: "POST" });
    log(s.status === 200 ? "✓ bots started the game" : `start: ${s.json.error}`);
  }

  // Drive loop.
  let lastPhaseKey = "";
  for (;;) {
    await sleep(2500);
    // Use the first bot's view to read public game state.
    const probe = await api(`/games/${gameId}`, { token: bots[0]!.token });
    if (probe.status !== 200) {
      log(`game gone (${probe.json.error}). stopping.`);
      return;
    }
    const view = probe.json.view;
    const phaseKey = `${view.phase}:${view.day}`;
    if (phaseKey !== lastPhaseKey) {
      lastPhaseKey = phaseKey;
      if (view.phase === "day") log(`☀️  Day ${view.day}`);
      else if (view.phase === "night") log(`🌙 Night ${view.day}`);
      const dead = view.players.filter((p: any) => !p.alive).map((p: any) => p.name);
      if (dead.length && view.phase === "day") log(`   dead: ${dead.join(", ")}`);
    }

    if (view.phase === "ended") {
      log(`🏁 ${view.winner === "town" ? "Town" : view.winner === "mafia" ? "Mafia" : "Nobody"} wins. Final roles:`);
      for (const p of view.players) log(`   ${p.name} — ${p.roleId}${p.alive ? "" : " (dead)"}`);
      return;
    }
    if (view.phase === "lobby") continue;

    // Each bot acts at most once per phase.
    for (const bot of bots) {
      const r = await api(`/games/${gameId}`, { token: bot.token });
      if (r.status !== 200) continue;
      const v = r.json.view;
      const you = v.you;
      if (!you || !you.alive) continue;
      const key = `${v.phase}:${v.day}`;
      if (bot.lastActed === key) {
        // already acted this phase; maybe chatter
        if (args.chat && Math.random() < 0.15) await maybeChat(gameId, bot, v);
        continue;
      }
      // Stagger: don't have every bot act on the very first tick.
      if (Math.random() < 0.4) continue;

      const living = v.players.filter((p: any) => p.alive && !p.isYou);
      if (v.phase === "day") {
        const target = Math.random() < 0.2 ? "nolynch" : pick(living)?.id;
        if (target) {
          await api(`/games/${gameId}/vote`, { token: bot.token, method: "POST", body: { targetId: target } });
          bot.lastActed = key;
          if (!args.quiet) log(`   🗳️  ${bot.username} → ${target === "nolynch" ? "no-lynch" : nameOf(v, target)}`);
        }
      } else if (v.phase === "night" && you.nightActionId) {
        const target = chooseNightTarget(v, you);
        if (target) {
          const res = await api(`/games/${gameId}/night-action`, {
            token: bot.token,
            method: "POST",
            body: { actionId: you.nightActionId, targetId: target },
          });
          if (res.status === 200) {
            bot.lastActed = key;
            if (!args.quiet) log(`   🌒 ${bot.username} (${you.roleId}) ${you.nightActionId} → ${nameOf(v, target)}`);
          }
        }
      }
      if (args.chat && Math.random() < 0.3) await maybeChat(gameId, bot, v);
    }
  }
}

function nameOf(view: any, seatId: string): string {
  return view.players.find((p: any) => p.id === seatId)?.name ?? seatId;
}

function chooseNightTarget(view: any, you: any): string | null {
  const living = view.players.filter((p: any) => p.alive);
  if (you.nightActionId === "kill") {
    const targets = living.filter((p: any) => !p.isYou && !p.isFellowMafia);
    return pick(targets)?.id ?? null;
  }
  if (you.nightActionId === "investigate") {
    return pick(living.filter((p: any) => !p.isYou))?.id ?? null;
  }
  if (you.nightActionId === "protect") {
    const targets = view.config.allowSelfProtect ? living : living.filter((p: any) => !p.isYou);
    return pick(targets)?.id ?? null;
  }
  return null;
}

async function maybeChat(gameId: string, bot: Bot, view: any) {
  const channel = view.phase === "night" && view.you?.alignment === "mafia" ? "mafia" : "day";
  await api(`/games/${gameId}/chat`, {
    token: bot.token,
    method: "POST",
    body: { channel, body: pick(CHATTER) },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
