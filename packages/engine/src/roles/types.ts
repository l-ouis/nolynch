import type { Alignment, GameState, Player } from "../types.js";
import type { GameEvent } from "../events.js";

/**
 * Mutable working set threaded through night resolution. Resolvers read and
 * mutate this; the engine turns the accumulated facts into events afterwards.
 */
export interface NightContext {
  state: GameState;
  /** Seats that received protection this night. */
  protectedPlayers: Set<string>;
  /** Seats that were roleblocked this night (their actions are cancelled). */
  blocked: Set<string>;
  /** Pending kills, applied after all resolvers run. */
  kills: { targetId: string; sourceId: string }[];
  /** Private/observational events produced during resolution (e.g. cop result). */
  events: GameEvent[];
}

/**
 * A night ability attached to a role. Resolution runs all abilities in
 * ascending `priority` order, so e.g. protection (low) runs before kills.
 */
export interface NightAbility {
  /** Stable id matched against submitted actions, e.g. "kill". */
  id: string;
  /** Lower runs first. protect=10, kill=20, investigate=30 by convention. */
  priority: number;
  /** Does this ability take a target? Defaults to true. */
  targeted?: boolean;
  /**
   * Shared faction action (e.g. the mafia kill). Only one actor's submission
   * resolves per night for the faction; the engine keeps the latest.
   */
  faction?: Alignment;
  /** Whether `actor` may use this ability tonight. Defaults to true if alive. */
  canAct?(actor: Player, state: GameState): boolean;
  /** Validate a chosen target; return an error string, or null if valid. */
  validateTarget?(actor: Player, targetId: string | null, state: GameState): string | null;
  /** Apply the ability's effect to the night context. */
  resolve(actorId: string, targetId: string | null, ctx: NightContext): void;
}

/**
 * A role definition. Roles are data: to add one, register a RoleDef. Most
 * behaviour lives in declarative ability resolvers, keeping the core closed
 * for modification but open for extension.
 */
export interface RoleDef {
  id: string;
  name: string;
  alignment: Alignment;
  /** Short blurb shown to the player who holds the role. */
  description: string;
  nightAbility?: NightAbility;
  /**
   * What this player appears as to investigative roles. Defaults to the role's
   * own alignment, but framers/godfathers can override.
   */
  appearsAs?(self: Player, state: GameState): Alignment;
}
