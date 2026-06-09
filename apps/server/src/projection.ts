import { type GameEvent, type GameState, getRole } from "@nolynch/engine";

/** Everything we need to know about a viewer to filter information for them. */
export interface Viewer {
  /** The viewer's seat id, or null if they are a spectator / not seated. */
  seatId: string | null;
  isMafia: boolean;
  isDead: boolean;
}

export function viewerFor(state: GameState, userId: string): Viewer {
  const seat = state.players.find((p) => p.userId === userId);
  if (!seat) return { seatId: null, isMafia: false, isDead: false };
  const role = seat.roleId ? getRole(seat.roleId) : undefined;
  return { seatId: seat.id, isMafia: role?.alignment === "mafia", isDead: !seat.alive };
}

/** Whether an event may be delivered to / shown to a viewer. */
export function canSee(event: GameEvent, viewer: Viewer): boolean {
  const v = event.visibility;
  if (v === "public") return true;
  if (v === "mafia") return viewer.isMafia;
  if (v === "dead") return viewer.isDead;
  return viewer.seatId === v.player;
}

/** Can this seat's role be revealed to the given viewer right now? */
function roleVisible(
  state: GameState,
  seatUserIsMafia: boolean,
  isYou: boolean,
  dead: boolean,
  viewer: Viewer,
): boolean {
  if (state.phase === "ended") return true; // full reveal at game end
  if (isYou) return true;
  if (dead && state.config.revealRoleOnDeath) return true;
  if (viewer.isMafia && seatUserIsMafia) return true; // mafia know each other
  return false;
}

export interface PlayerView {
  id: string;
  name: string;
  alive: boolean;
  deathDay: number | null;
  isYou: boolean;
  /** Revealed role id, or null when hidden from this viewer. */
  roleId: string | null;
  /** True when this seat is a known teammate of a mafia viewer. */
  isFellowMafia: boolean;
}

export interface GameView {
  id: string;
  phase: GameState["phase"];
  day: number;
  winner: GameState["winner"];
  version: number;
  config: GameState["config"];
  /** The viewer's own seat, if seated. */
  you: {
    seatId: string;
    roleId: string | null;
    roleName: string | null;
    alignment: string | null;
    alive: boolean;
    /** The night ability id available to the viewer, if any. */
    nightActionId: string | null;
    /** The vote this viewer has cast this day, if any. */
    myVote: string | null;
  } | null;
  players: PlayerView[];
  /** Public day-phase tally: seat id (or "nolynch") -> vote count. */
  voteCounts: Record<string, number>;
}

/** Build a sanitized, per-viewer view of the game. */
export function viewForUser(state: GameState, userId: string): GameView {
  const viewer = viewerFor(state, userId);
  const mySeat = state.players.find((p) => p.userId === userId) ?? null;
  const myRole = mySeat?.roleId ? getRole(mySeat.roleId) : undefined;

  const players: PlayerView[] = state.players.map((p) => {
    const role = p.roleId ? getRole(p.roleId) : undefined;
    const seatIsMafia = role?.alignment === "mafia";
    const isYou = p.userId === userId;
    const visible = roleVisible(state, seatIsMafia, isYou, !p.alive, viewer);
    return {
      id: p.id,
      name: p.name,
      alive: p.alive,
      deathDay: p.deathDay,
      isYou,
      roleId: visible ? p.roleId : null,
      isFellowMafia: viewer.isMafia && seatIsMafia && !isYou,
    };
  });

  const voteCounts: Record<string, number> = {};
  for (const target of Object.values(state.votes)) {
    voteCounts[target] = (voteCounts[target] ?? 0) + 1;
  }

  return {
    id: state.id,
    phase: state.phase,
    day: state.day,
    winner: state.winner,
    version: state.version,
    config: state.config,
    you: mySeat
      ? {
          seatId: mySeat.id,
          roleId: mySeat.roleId,
          roleName: myRole?.name ?? null,
          alignment: myRole?.alignment ?? null,
          alive: mySeat.alive,
          nightActionId: myRole?.nightAbility?.id ?? null,
          myVote: state.votes[mySeat.id] ?? null,
        }
      : null,
    players,
    voteCounts,
  };
}
