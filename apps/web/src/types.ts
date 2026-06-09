// Mirrors of the server's projected view shapes. Kept intentionally small —
// the client only needs what it renders.

export interface PlayerView {
  id: string;
  name: string;
  alive: boolean;
  deathDay: number | null;
  isYou: boolean;
  roleId: string | null;
  isFellowMafia: boolean;
}

export interface GameView {
  id: string;
  phase: "lobby" | "day" | "night" | "ended";
  day: number;
  winner: "town" | "mafia" | "neutral" | null;
  version: number;
  config: {
    setupId: string;
    dayLengthSeconds: number;
    nightLengthSeconds: number;
    revealRoleOnDeath: boolean;
    allowSelfProtect: boolean;
  };
  you: {
    seatId: string;
    roleId: string | null;
    roleName: string | null;
    alignment: string | null;
    alive: boolean;
    nightActionId: string | null;
    myVote: string | null;
  } | null;
  players: PlayerView[];
  voteCounts: Record<string, number>;
}

export interface GameMeta {
  id: string;
  name: string;
  phaseEndsAt: string | null;
}

export interface GameEvent {
  type: string;
  day: number;
  /** ISO creation time, used to interleave events with chat in the thread. */
  at?: string;
  [key: string]: unknown;
}

export interface RoleInfo {
  id: string;
  name: string;
  alignment: string;
  description: string;
  hasNightAction: boolean;
  nightActionId: string | null;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  body: string;
  createdAt: string;
}

export interface GameListItem {
  id: string;
  name: string;
  status: string;
  phase: string;
  day: number;
  winner: string | null;
  phase_ends_at: string | null;
  player_count: string;
  config: GameView["config"];
}
