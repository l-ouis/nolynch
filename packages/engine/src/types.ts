/**
 * Core domain types for the nolynch game engine.
 *
 * The engine is pure and deterministic: game state is derived entirely by
 * folding an append-only list of {@link GameEvent}s. Nothing here performs IO.
 */

export type Alignment = "town" | "mafia" | "neutral";

export type Phase = "lobby" | "day" | "night" | "ended";

/** A seat in a game. `userId` ties the seat to an external account. */
export interface Player {
  /** Stable per-game seat id (e.g. "p1"). Used everywhere in engine logic. */
  id: string;
  /** External account id. The engine never interprets this. */
  userId: string;
  /** Display name, for convenience in events/logs. */
  name: string;
  roleId: string | null;
  alive: boolean;
  /** Set when the player dies; null while alive. */
  deathDay: number | null;
}

/** A single pending night action, keyed by the acting seat. */
export interface NightAction {
  /** Seat id of the actor. For faction actions, the last actor to submit. */
  actorId: string;
  /** The role-action id this fulfills, e.g. "kill" | "protect" | "investigate". */
  actionId: string;
  /** Chosen target seat id, or null for actions that take no target. */
  targetId: string | null;
}

/** Configuration that shapes a game's rules. Extensible by design. */
export interface GameConfig {
  /** Setup id resolved against the setup registry (e.g. "classic"). */
  setupId: string;
  /** Real-world duration of a day phase, in seconds. */
  dayLengthSeconds: number;
  /** Real-world duration of a night phase, in seconds. */
  nightLengthSeconds: number;
  /** Reveal a player's role to everyone when they die. */
  revealRoleOnDeath: boolean;
  /** Allow the doctor to protect themselves. */
  allowSelfProtect: boolean;
}

/**
 * Complete game state. Always reconstructed by replaying events through
 * {@link applyEvent}; never mutated in place by callers.
 */
export interface GameState {
  id: string;
  /** Deterministic seed; all randomness derives from this. */
  seed: string;
  config: GameConfig;
  phase: Phase;
  /** 0 in lobby; first day is day 1. Night N follows day N. */
  day: number;
  players: Player[];
  /** Day-phase votes: voterSeatId -> targetSeatId or "nolynch". */
  votes: Record<string, string>;
  /** Night actions submitted this night, keyed by actor seat id. */
  nightActions: Record<string, NightAction>;
  /** Set once the game ends. */
  winner: Alignment | null;
  /** Monotonic count of applied events; doubles as an optimistic version. */
  version: number;
}
