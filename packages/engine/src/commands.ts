import type { GameConfig } from "./types.js";

/**
 * Commands are *intents*. They are validated by {@link decide}, which either
 * rejects them or emits the resulting {@link GameEvent}s. Player-driven
 * commands carry the acting user; system commands (the timer tick) do not.
 */
export type Command =
  | { type: "CreateGame"; gameId: string; seed: string; config: GameConfig }
  | { type: "JoinGame"; userId: string; name: string; playerId: string }
  | { type: "LeaveGame"; userId: string }
  | { type: "StartGame" }
  | { type: "CastVote"; userId: string; targetId: string | "nolynch" }
  | { type: "ClearVote"; userId: string }
  | { type: "SubmitNightAction"; userId: string; actionId: string; targetId: string | null }
  /** Emitted by the scheduler when a phase timer expires (or all actions are in). */
  | { type: "AdvancePhase" };

export type CommandType = Command["type"];

/** Thrown by {@link decide} when a command is invalid in the current state. */
export class IllegalMoveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IllegalMoveError";
  }
}
