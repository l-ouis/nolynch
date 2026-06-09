import type { GameEvent } from "./events.js";
import type { GameState, Player } from "./types.js";
import { getRole } from "./roles/definitions.js";

/**
 * Fold a single event into state, returning a new state. This is the *only*
 * way state changes. `applyEvent(undefined, GameCreated)` bootstraps a game;
 * every other event requires existing state.
 *
 * Pure and total: events are facts, so this never throws on a well-formed
 * event sequence (validation happens earlier, in `decide`).
 */
export function applyEvent(state: GameState | undefined, event: GameEvent): GameState {
  if (event.type === "GameCreated") {
    return {
      id: event.gameId,
      seed: event.seed,
      config: event.config,
      phase: "lobby",
      day: 0,
      players: [],
      votes: {},
      nightActions: {},
      winner: null,
      version: 1,
    };
  }

  if (!state) throw new Error(`Cannot apply ${event.type} before GameCreated`);
  const next = bump(state);

  switch (event.type) {
    case "PlayerJoined":
      next.players = [
        ...state.players,
        {
          id: event.playerId,
          userId: event.userId,
          name: event.name,
          roleId: null,
          alive: true,
          deathDay: null,
        },
      ];
      return next;

    case "PlayerLeft":
      next.players = state.players.filter((p) => p.id !== event.playerId);
      return next;

    case "GameStarted": {
      // Role assignment only; the paired PhaseChanged moves the game into day 1.
      const byId = new Map(event.assignments.map((a) => [a.playerId, a.roleId]));
      next.players = state.players.map((p) => ({ ...p, roleId: byId.get(p.id) ?? p.roleId }));
      return next;
    }

    case "PhaseChanged":
      next.phase = event.to;
      next.day = event.day;
      // Day-phase tally and night-action board reset on every transition.
      next.votes = {};
      next.nightActions = {};
      return next;

    case "VoteCast":
      next.votes = { ...state.votes, [event.voterId]: event.targetId };
      return next;

    case "VoteCleared": {
      const votes = { ...state.votes };
      delete votes[event.voterId];
      next.votes = votes;
      return next;
    }

    case "NightActionSubmitted": {
      const actor = state.players.find((p) => p.id === event.actorId);
      const ability = actor?.roleId ? getRole(actor.roleId)?.nightAbility : undefined;
      // Faction abilities (e.g. the mafia kill) collapse to one slot: the
      // latest submission wins. Personal abilities key off the actor.
      const key = ability?.faction ? `faction:${ability.faction}` : event.actorId;
      next.nightActions = {
        ...state.nightActions,
        [key]: { actorId: event.actorId, actionId: event.actionId, targetId: event.targetId },
      };
      return next;
    }

    case "PlayerLynched":
    case "PlayerKilled":
      next.players = killSeat(state.players, event.playerId, state.day);
      return next;

    case "GameEnded":
      next.phase = "ended";
      next.winner = event.winner;
      return next;

    // Observational events carry no state change.
    case "NoLynch":
    case "PlayerProtected":
    case "InvestigationResult":
      return next;
  }
}

/** Replay a full event log into final state. */
export function reduceEvents(events: readonly GameEvent[]): GameState {
  let state: GameState | undefined;
  for (const event of events) state = applyEvent(state, event);
  if (!state) throw new Error("Empty event log: no GameCreated event");
  return state;
}

function bump(state: GameState): GameState {
  return { ...state, version: state.version + 1 };
}

function killSeat(players: Player[], playerId: string, day: number): Player[] {
  return players.map((p) =>
    p.id === playerId ? { ...p, alive: false, deathDay: day } : p,
  );
}
