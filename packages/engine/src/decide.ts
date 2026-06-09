import { type Command, IllegalMoveError } from "./commands.js";
import type { GameEvent } from "./events.js";
import type { GameState, Phase, Player } from "./types.js";
import { applyEvent } from "./apply.js";
import { getRole } from "./roles/definitions.js";
import { getSetup } from "./setups.js";
import { checkWinner } from "./winconditions.js";
import { createRng } from "./rng.js";
import type { NightContext } from "./roles/types.js";

/** Time context for commands whose events carry wall-clock deadlines. */
export interface DecideContext {
  /** Epoch ms "now". When omitted, phase deadlines are emitted as null. */
  now?: number;
}

/**
 * Validate a command against current state and return the events it produces.
 * Throws {@link IllegalMoveError} if the command is not legal. Pure: identical
 * (state, command, ctx) always yields identical events.
 */
export function decide(state: GameState, command: Command, ctx: DecideContext = {}): GameEvent[] {
  switch (command.type) {
    case "CreateGame":
      throw new IllegalMoveError("CreateGame is produced directly, not via decide");

    case "JoinGame":
      return decideJoin(state, command);

    case "LeaveGame":
      return decideLeave(state, command);

    case "StartGame":
      return decideStart(state, ctx);

    case "CastVote":
      return decideVote(state, command);

    case "ClearVote":
      return decideClearVote(state, command);

    case "SubmitNightAction":
      return decideNightAction(state, command);

    case "AdvancePhase":
      return decideAdvance(state, ctx);
  }
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

function decideJoin(state: GameState, cmd: Extract<Command, { type: "JoinGame" }>): GameEvent[] {
  requirePhase(state, "lobby", "join");
  if (state.players.some((p) => p.userId === cmd.userId))
    throw new IllegalMoveError("You have already joined this game.");
  const setup = getSetup(state.config.setupId);
  if (setup && state.players.length >= setup.maxPlayers)
    throw new IllegalMoveError("This game is full.");
  return [
    {
      type: "PlayerJoined",
      playerId: cmd.playerId,
      userId: cmd.userId,
      name: cmd.name,
      day: 0,
      visibility: "public",
    },
  ];
}

function decideLeave(state: GameState, cmd: Extract<Command, { type: "LeaveGame" }>): GameEvent[] {
  requirePhase(state, "lobby", "leave");
  const seat = seatOf(state, cmd.userId);
  return [{ type: "PlayerLeft", playerId: seat.id, day: 0, visibility: "public" }];
}

function decideStart(state: GameState, ctx: DecideContext): GameEvent[] {
  requirePhase(state, "lobby", "start");
  const setup = getSetup(state.config.setupId);
  if (!setup) throw new IllegalMoveError(`Unknown setup "${state.config.setupId}".`);
  const n = state.players.length;
  if (n < setup.minPlayers)
    throw new IllegalMoveError(`Need at least ${setup.minPlayers} players to start (have ${n}).`);
  if (n > setup.maxPlayers)
    throw new IllegalMoveError(`Too many players for this setup (max ${setup.maxPlayers}).`);

  const roleIds = setup.rolesFor(n);
  // Deterministic, namespaced from the game seed so assignment is reproducible.
  const rng = createRng(`${state.seed}:assign`);
  const shuffledRoles = rng.shuffle(roleIds);
  const assignments = state.players.map((p, i) => ({
    playerId: p.id,
    roleId: shuffledRoles[i] as string,
  }));

  return [
    { type: "GameStarted", assignments, day: 0, visibility: "public" },
    phaseChange(state, "lobby", "day", 1, ctx, state.config.dayLengthSeconds),
  ];
}

// ---------------------------------------------------------------------------
// Day
// ---------------------------------------------------------------------------

function decideVote(state: GameState, cmd: Extract<Command, { type: "CastVote" }>): GameEvent[] {
  requirePhase(state, "day", "vote");
  const voter = livingSeatOf(state, cmd.userId);
  if (cmd.targetId !== "nolynch") {
    const target = state.players.find((p) => p.id === cmd.targetId);
    if (!target || !target.alive) throw new IllegalMoveError("You can only vote for a living player.");
  }
  return [
    { type: "VoteCast", voterId: voter.id, targetId: cmd.targetId, day: state.day, visibility: "public" },
  ];
}

function decideClearVote(
  state: GameState,
  cmd: Extract<Command, { type: "ClearVote" }>,
): GameEvent[] {
  requirePhase(state, "day", "clear your vote");
  const voter = livingSeatOf(state, cmd.userId);
  if (!(voter.id in state.votes)) throw new IllegalMoveError("You have no vote to clear.");
  return [{ type: "VoteCleared", voterId: voter.id, day: state.day, visibility: "public" }];
}

// ---------------------------------------------------------------------------
// Night
// ---------------------------------------------------------------------------

function decideNightAction(
  state: GameState,
  cmd: Extract<Command, { type: "SubmitNightAction" }>,
): GameEvent[] {
  requirePhase(state, "night", "act");
  const actor = livingSeatOf(state, cmd.userId);
  const role = actor.roleId ? getRole(actor.roleId) : undefined;
  const ability = role?.nightAbility;
  if (!ability || ability.id !== cmd.actionId)
    throw new IllegalMoveError("You have no such night action.");
  if (ability.canAct && !ability.canAct(actor, state))
    throw new IllegalMoveError("You cannot use that action tonight.");
  if (ability.targeted !== false) {
    const err = ability.validateTarget?.(actor, cmd.targetId, state);
    if (err) throw new IllegalMoveError(err);
  }
  return [
    {
      type: "NightActionSubmitted",
      actorId: actor.id,
      actionId: cmd.actionId,
      targetId: cmd.targetId,
      day: state.day,
      visibility: ability.faction === "mafia" ? "mafia" : { player: actor.id },
    },
  ];
}

// ---------------------------------------------------------------------------
// Phase advancement (scheduler-driven)
// ---------------------------------------------------------------------------

function decideAdvance(state: GameState, ctx: DecideContext): GameEvent[] {
  if (state.phase === "day") return resolveDay(state, ctx);
  if (state.phase === "night") return resolveNight(state, ctx);
  throw new IllegalMoveError(`Cannot advance phase from "${state.phase}".`);
}

function resolveDay(state: GameState, ctx: DecideContext): GameEvent[] {
  const events: GameEvent[] = [];
  const lynched = tallyVotes(state);

  if (lynched) {
    const seat = state.players.find((p) => p.id === lynched);
    events.push({
      type: "PlayerLynched",
      playerId: lynched,
      roleId: state.config.revealRoleOnDeath ? (seat?.roleId ?? null) : null,
      day: state.day,
      visibility: "public",
    });
  } else {
    events.push({ type: "NoLynch", day: state.day, visibility: "public" });
  }

  return concludePhase(state, events, "day", "night", state.day, ctx, state.config.nightLengthSeconds);
}

function resolveNight(state: GameState, ctx: DecideContext): GameEvent[] {
  const nctx: NightContext = {
    state,
    protectedPlayers: new Set(),
    blocked: new Set(),
    kills: [],
    events: [],
  };

  // Run every submitted ability in priority order (protect < kill < investigate).
  const submitted = Object.values(state.nightActions);
  const withPriority = submitted
    .map((a) => {
      const actor = state.players.find((p) => p.id === a.actorId);
      const ability = actor?.roleId ? getRole(actor.roleId)?.nightAbility : undefined;
      return ability && ability.id === a.actionId ? { action: a, ability } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((l, r) => l.ability.priority - r.ability.priority);

  for (const { action, ability } of withPriority) {
    if (nctx.blocked.has(action.actorId)) continue;
    ability.resolve(action.actorId, action.targetId, nctx);
  }

  const events: GameEvent[] = [...nctx.events];

  // Apply kills last, honouring protection and de-duplicating targets.
  const killed = new Set<string>();
  for (const kill of nctx.kills) {
    if (nctx.protectedPlayers.has(kill.targetId) || killed.has(kill.targetId)) continue;
    killed.add(kill.targetId);
    const seat = state.players.find((p) => p.id === kill.targetId);
    events.push({
      type: "PlayerKilled",
      playerId: kill.targetId,
      sourceId: kill.sourceId,
      roleId: state.config.revealRoleOnDeath ? (seat?.roleId ?? null) : null,
      day: state.day,
      visibility: "public",
    });
  }

  return concludePhase(state, events, "night", "day", state.day + 1, ctx, state.config.dayLengthSeconds);
}

/**
 * After a phase's eliminations are decided, fold them, check for a winner, and
 * append either GameEnded or the next PhaseChanged.
 */
function concludePhase(
  state: GameState,
  events: GameEvent[],
  from: Phase,
  to: Phase,
  nextDay: number,
  ctx: DecideContext,
  nextPhaseSeconds: number,
): GameEvent[] {
  const projected = events.reduce<GameState>((s, e) => applyEvent(s, e), state);
  const winner = checkWinner(projected);
  if (winner) {
    events.push({ type: "GameEnded", winner, day: state.day, visibility: "public" });
  } else {
    events.push(phaseChange(state, from, to, nextDay, ctx, nextPhaseSeconds));
  }
  return events;
}

/** Tally day votes. Returns the seat to lynch, or null for no-lynch / tie. */
function tallyVotes(state: GameState): string | null {
  const counts = new Map<string, number>();
  for (const target of Object.values(state.votes)) {
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  let tied = false;
  for (const [target, count] of counts) {
    if (count > bestCount) {
      best = target;
      bestCount = count;
      tied = false;
    } else if (count === bestCount) {
      tied = true;
    }
  }
  if (best === null || best === "nolynch" || tied) return null;
  return best;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function phaseChange(
  state: GameState,
  from: Phase,
  to: Phase,
  day: number,
  ctx: DecideContext,
  durationSeconds: number,
): GameEvent {
  const endsAt = ctx.now != null ? ctx.now + durationSeconds * 1000 : null;
  return { type: "PhaseChanged", from, to, day, endsAt, visibility: "public" };
}

function requirePhase(state: GameState, phase: Phase, action: string): void {
  if (state.phase !== phase)
    throw new IllegalMoveError(`You can only ${action} during the ${phase} phase.`);
}

function seatOf(state: GameState, userId: string): Player {
  const seat = state.players.find((p) => p.userId === userId);
  if (!seat) throw new IllegalMoveError("You are not in this game.");
  return seat;
}

function livingSeatOf(state: GameState, userId: string): Player {
  const seat = seatOf(state, userId);
  if (!seat.alive) throw new IllegalMoveError("Dead players cannot do that.");
  return seat;
}
