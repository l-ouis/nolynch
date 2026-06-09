import type { Command } from "./commands.js";
import type { GameConfig } from "./types.js";
import type { GameEvent } from "./events.js";
import { decide, type DecideContext } from "./decide.js";
import { applyEvent, reduceEvents } from "./apply.js";

/** Build the genesis event for a new game. */
export function createGame(gameId: string, seed: string, config: GameConfig): GameEvent {
  return { type: "GameCreated", gameId, seed, config, day: 0, visibility: "public" };
}

/**
 * Apply a command on top of an existing event log. Returns the new events plus
 * the resulting state — the unit the server persists and broadcasts.
 */
export function runCommand(
  log: readonly GameEvent[],
  command: Command,
  ctx: DecideContext = {},
): { events: GameEvent[]; state: ReturnType<typeof reduceEvents> } {
  const current = reduceEvents(log);
  const events = decide(current, command, ctx);
  const state = events.reduce(applyEvent, current);
  return { events, state };
}
