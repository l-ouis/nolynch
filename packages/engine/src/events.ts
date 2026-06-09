import type { Alignment, GameConfig, Phase } from "./types.js";

/**
 * Events are the source of truth. Every change to a game is expressed as one
 * of these, appended to an immutable log and folded into state by
 * {@link applyEvent}. Events are facts about the past — never rejected.
 *
 * `visibility` is metadata for the server's fan-out layer (who may see an
 * event); the engine itself ignores it when folding state.
 */

interface BaseEvent {
  /** Day number the event occurred on (0 during lobby). */
  day: number;
  /**
   * Who is allowed to observe this event.
   * - "public": everyone in the game
   * - "mafia": living mafia only
   * - "dead": the graveyard channel
   * - { player }: a single seat (e.g. private investigation result)
   */
  visibility: "public" | "mafia" | "dead" | { player: string };
}

export type GameEvent = BaseEvent &
  (
    | { type: "GameCreated"; gameId: string; seed: string; config: GameConfig }
    | { type: "PlayerJoined"; playerId: string; userId: string; name: string }
    | { type: "PlayerLeft"; playerId: string }
    | { type: "GameStarted"; assignments: { playerId: string; roleId: string }[] }
    | { type: "PhaseChanged"; from: Phase; to: Phase; day: number; endsAt: number | null }
    | { type: "VoteCast"; voterId: string; targetId: string | "nolynch" }
    | { type: "VoteCleared"; voterId: string }
    | { type: "NightActionSubmitted"; actorId: string; actionId: string; targetId: string | null }
    | { type: "PlayerLynched"; playerId: string; roleId: string | null }
    | { type: "NoLynch" }
    | { type: "PlayerKilled"; playerId: string; sourceId: string; roleId: string | null }
    | { type: "PlayerProtected"; playerId: string }
    | { type: "InvestigationResult"; copId: string; targetId: string; result: Alignment }
    | { type: "GameEnded"; winner: Alignment }
  );

export type GameEventType = GameEvent["type"];
