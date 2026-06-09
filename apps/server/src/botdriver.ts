import { randomBytes, randomUUID } from "node:crypto";
import { type GameState, IllegalMoveError, getRole } from "@nolynch/engine";
import { query } from "./db.js";
import { hashPassword } from "./auth.js";
import { applyCommand, loadState, NotFoundError } from "./store.js";
import { bus } from "./bus.js";

/**
 * In-process bot players. Bots are ordinary users flagged `is_bot`; they join a
 * game like anyone else, then act in response to committed phase changes that
 * arrive on the bus. No polling, no separate process — and because the bus
 * fires whenever the scheduler advances a phase, bots resume after a restart.
 */

const BOT_NAMES = [
  "Aria", "Boyd", "Cleo", "Dex", "Esme", "Fox", "Greer", "Hale",
  "Iris", "Jax", "Kira", "Lor", "Mara", "Nyx", "Orin", "Pia", "Quinn", "Rae", "Sol", "Tova",
];

const pick = (xs: any[]): any => xs[Math.floor(Math.random() * xs.length)];

/** Cache of bot userIds per game (bots don't change mid-game). */
const botCache = new Map<string, Set<string>>();
/** Guards against scheduling a bot's action twice in the same phase. */
const scheduled = new Set<string>();

async function createBotUser(displayName: string): Promise<string> {
  const username = `bot_${displayName}_${randomBytes(3).toString("hex")}`.toLowerCase();
  const hash = await hashPassword(randomBytes(16).toString("hex"));
  const { rows } = await query<{ id: string }>(
    "INSERT INTO users (username, password_hash, is_bot) VALUES ($1, $2, true) RETURNING id",
    [username, hash],
  );
  return rows[0]!.id;
}

/** Add up to `count` bots to a lobby game. Returns how many were added. */
export async function fillWithBots(gameId: string, count: number): Promise<number> {
  const state = await loadState(gameId);
  if (!state) throw new NotFoundError("game not found");
  if (state.phase !== "lobby") throw new IllegalMoveError("Bots can only be added in the lobby.");

  const used = new Set(state.players.map((p) => p.name));
  const cache = botCache.get(gameId) ?? new Set<string>();
  let added = 0;
  for (let i = 0; i < count; i++) {
    // Pick a display name not already at the table.
    const base = BOT_NAMES[(state.players.length + i) % BOT_NAMES.length]!;
    let name = base;
    let n = 2;
    while (used.has(name)) name = `${base} ${n++}`;
    used.add(name);

    const userId = await createBotUser(name);
    try {
      await applyCommand(gameId, { type: "JoinGame", userId, name, playerId: `p_${randomUUID()}` });
      cache.add(userId);
      added++;
    } catch (err) {
      if (err instanceof IllegalMoveError) break; // table full
      throw err;
    }
  }
  botCache.set(gameId, cache);
  return added;
}

async function botsFor(gameId: string, state: GameState): Promise<Set<string>> {
  let s = botCache.get(gameId);
  if (!s) {
    const userIds = state.players.map((p) => p.userId);
    const { rows } = await query<{ id: string }>(
      "SELECT id FROM users WHERE is_bot = true AND id = ANY($1::uuid[])",
      [userIds],
    );
    s = new Set(rows.map((r) => r.id));
    botCache.set(gameId, s);
  }
  return s;
}

/** Subscribe bots to the game bus. Call once at startup. */
export function registerBotDriver(): void {
  bus.onGame(({ gameId, state }) => {
    if (state.phase === "ended") {
      botCache.delete(gameId);
      return;
    }
    if (state.phase !== "day" && state.phase !== "night") return;
    void scheduleBots(gameId, state);
  });
}

async function scheduleBots(gameId: string, state: GameState): Promise<void> {
  const bots = await botsFor(gameId, state);
  if (bots.size === 0) return;
  const token = `${gameId}:${state.phase}:${state.day}`;
  for (const p of state.players) {
    if (!p.alive || !bots.has(p.userId)) continue;
    const key = `${token}:${p.userId}`;
    if (scheduled.has(key)) continue;
    scheduled.add(key);
    // Stagger actions so the table doesn't move in lockstep.
    const delay = 1200 + Math.random() * 5000;
    setTimeout(() => void actBot(gameId, p.userId, state.phase, state.day), delay);
  }
}

async function actBot(gameId: string, userId: string, phase: string, day: number): Promise<void> {
  try {
    const state = await loadState(gameId);
    if (!state || state.phase !== phase || state.day !== day) return; // phase moved on
    const seat = state.players.find((p) => p.userId === userId);
    if (!seat || !seat.alive) return;

    if (phase === "day") {
      const living = state.players.filter((p) => p.alive && p.id !== seat.id);
      const target = Math.random() < 0.2 ? "nolynch" : pick(living)?.id;
      if (target) await applyCommand(gameId, { type: "CastVote", userId, targetId: target });
      return;
    }

    const ability = seat.roleId ? getRole(seat.roleId)?.nightAbility : undefined;
    if (!ability) return;
    const target = chooseNightTarget(state, seat.id, ability.id);
    if (target) {
      await applyCommand(gameId, { type: "SubmitNightAction", userId, actionId: ability.id, targetId: target });
    }
  } catch (err) {
    if (!(err instanceof IllegalMoveError)) console.error("[bot] action failed:", err);
  }
}

function chooseNightTarget(state: GameState, selfSeatId: string, actionId: string): string | null {
  const living = state.players.filter((p) => p.alive);
  if (actionId === "kill") {
    const targets = living.filter(
      (p) => p.id !== selfSeatId && getRole(p.roleId ?? "")?.alignment !== "mafia",
    );
    return pick(targets)?.id ?? null;
  }
  if (actionId === "protect") {
    const targets = state.config.allowSelfProtect ? living : living.filter((p) => p.id !== selfSeatId);
    return pick(targets)?.id ?? null;
  }
  // investigate and any other targeted ability
  return pick(living.filter((p) => p.id !== selfSeatId))?.id ?? null;
}
