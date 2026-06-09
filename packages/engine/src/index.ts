/**
 * @nolynch/engine — pure, deterministic forum-mafia rules engine.
 *
 * Mental model:
 *   commands (intents) --decide--> events (facts) --applyEvent--> state
 *
 * Nothing here touches IO or the clock (time is passed in explicitly), so the
 * whole engine is replayable and trivially testable.
 */

export type {
  Alignment,
  Phase,
  Player,
  NightAction,
  GameConfig,
  GameState,
} from "./types.js";

export type { GameEvent, GameEventType } from "./events.js";
export { type Command, type CommandType, IllegalMoveError } from "./commands.js";

export { decide, type DecideContext } from "./decide.js";
export { applyEvent, reduceEvents } from "./apply.js";
export { createGame, runCommand } from "./game.js";
export { checkWinner } from "./winconditions.js";
export { createRng, type Rng } from "./rng.js";

export type { RoleDef, NightAbility, NightContext } from "./roles/types.js";
export {
  ROLE_REGISTRY,
  getRole,
  villager,
  doctor,
  cop,
  mafioso,
} from "./roles/definitions.js";

export { SETUP_REGISTRY, getSetup, type Setup } from "./setups.js";
