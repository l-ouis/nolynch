import type { Alignment, GameState } from "./types.js";
import { getRole } from "./roles/definitions.js";

/**
 * Determine whether the game has been decided. Returns the winning alignment,
 * or null if play continues. Evaluated after every elimination.
 *
 * - Town wins when no Mafia remain.
 * - Mafia wins when they reach parity with everyone else (they can no longer
 *   be out-voted).
 */
export function checkWinner(state: GameState): Alignment | null {
  const living = state.players.filter((p) => p.alive);
  const mafia = living.filter((p) => alignmentOf(p.roleId) === "mafia");
  const nonMafia = living.length - mafia.length;

  if (mafia.length === 0) return "town";
  if (mafia.length >= nonMafia) return "mafia";
  return null;
}

function alignmentOf(roleId: string | null): Alignment | null {
  if (!roleId) return null;
  return getRole(roleId)?.alignment ?? null;
}
