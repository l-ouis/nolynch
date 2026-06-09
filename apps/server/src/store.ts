import {
  type Command,
  type GameConfig,
  type GameEvent,
  type GameState,
  createGame,
  decide,
  applyEvent,
  reduceEvents,
  getRole,
} from "@nolynch/engine";
import { query, withTransaction } from "./db.js";
import { bus } from "./bus.js";

export interface GameRow {
  id: string;
  name: string;
  status: string;
  phase: string;
  day: number;
  winner: string | null;
  phase_ends_at: string | null;
  created_by: string;
  config: GameConfig;
  player_count: number;
}

/** Create a new game, persisting its genesis event. */
export async function newGame(
  name: string,
  config: GameConfig,
  createdBy: string,
): Promise<string> {
  const seed = `${Date.now().toString(36)}-${Math.round(performance.now())}-${createdBy.slice(0, 8)}`;
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO games (name, seed, config, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
      [name, seed, config, createdBy],
    );
    const gameId = rows[0]!.id;
    const genesis = createGame(gameId, seed, config);
    await client.query(
      `INSERT INTO game_events (game_id, seq, type, payload) VALUES ($1, $2, $3, $4)`,
      [gameId, 1, genesis.type, genesis],
    );
    return gameId;
  });
}

export async function loadEvents(gameId: string): Promise<GameEvent[]> {
  const { rows } = await query<{ payload: GameEvent }>(
    `SELECT payload FROM game_events WHERE game_id = $1 ORDER BY seq ASC`,
    [gameId],
  );
  return rows.map((r) => r.payload);
}

export async function loadState(gameId: string): Promise<GameState | null> {
  const events = await loadEvents(gameId);
  if (events.length === 0) return null;
  return reduceEvents(events);
}

/**
 * The heart of the write path. Loads the game under a row lock, runs the
 * command through the pure engine, appends the resulting events, and keeps the
 * denormalized `games` row in sync. On commit, broadcasts via the bus.
 *
 * Throws engine `IllegalMoveError` for invalid moves (callers map to HTTP 400).
 */
export async function applyCommand(
  gameId: string,
  command: Command,
): Promise<{ events: GameEvent[]; state: GameState }> {
  const result = await withTransaction(async (client) => {
    // Serialize concurrent commands on the same game.
    const locked = await client.query(`SELECT id FROM games WHERE id = $1 FOR UPDATE`, [gameId]);
    if (locked.rowCount === 0) throw new NotFoundError("game not found");

    const { rows } = await client.query<{ payload: GameEvent; seq: number }>(
      `SELECT payload, seq FROM game_events WHERE game_id = $1 ORDER BY seq ASC`,
      [gameId],
    );
    const log = rows.map((r) => r.payload);
    const maxSeq = rows.length ? rows[rows.length - 1]!.seq : 0;
    const state = reduceEvents(log);

    const newEvents = decide(state, command, { now: Date.now() });
    if (newEvents.length === 0) return { events: [], state };
    const newState = newEvents.reduce(applyEvent, state);

    let seq = maxSeq;
    for (const ev of newEvents) {
      seq += 1;
      await client.query(
        `INSERT INTO game_events (game_id, seq, type, payload) VALUES ($1, $2, $3, $4)`,
        [gameId, seq, ev.type, ev],
      );
    }

    await syncGameRow(client, gameId, newEvents, newState);
    if (newState.phase === "ended" && state.phase !== "ended") {
      await recordResults(client, gameId, newState);
    }

    return { events: newEvents, state: newState };
  });

  if (result.events.length > 0) {
    bus.emitGame({ gameId, events: result.events, state: result.state });
  }
  return result;
}

/** Update the denormalized projection used for listing and scheduling. */
async function syncGameRow(
  client: { query: (q: string, p?: unknown[]) => Promise<unknown> },
  gameId: string,
  events: GameEvent[],
  state: GameState,
): Promise<void> {
  const status =
    state.phase === "lobby" ? "lobby" : state.phase === "ended" ? "ended" : "active";

  // Only a PhaseChanged carries a new deadline; other commands leave it intact.
  const phaseChange = [...events].reverse().find((e) => e.type === "PhaseChanged");
  if (phaseChange && phaseChange.type === "PhaseChanged") {
    const endsAt = phaseChange.endsAt != null ? new Date(phaseChange.endsAt).toISOString() : null;
    await client.query(
      `UPDATE games SET status=$2, phase=$3, day=$4, winner=$5, phase_ends_at=$6 WHERE id=$1`,
      [gameId, status, state.phase, state.day, state.winner, endsAt],
    );
  } else {
    await client.query(`UPDATE games SET status=$2, phase=$3, day=$4, winner=$5 WHERE id=$1`, [
      gameId,
      status,
      state.phase,
      state.day,
      state.winner,
    ]);
  }
}

/** Persist per-seat results for profile stats when a game ends. */
async function recordResults(
  client: { query: (q: string, p?: unknown[]) => Promise<unknown> },
  gameId: string,
  state: GameState,
): Promise<void> {
  for (const p of state.players) {
    if (!p.roleId) continue;
    const role = getRole(p.roleId);
    const alignment = role?.alignment ?? "neutral";
    const won = state.winner === alignment;
    await client.query(
      `INSERT INTO game_results (game_id, user_id, role_id, alignment, won, survived)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (game_id, user_id) DO NOTHING`,
      [gameId, p.userId, p.roleId, alignment, won, p.alive],
    );
  }
}

export class NotFoundError extends Error {}
