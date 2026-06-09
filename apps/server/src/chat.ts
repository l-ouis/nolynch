import type { Phase } from "@nolynch/engine";
import { query } from "./db.js";
import { bus } from "./bus.js";
import type { Viewer } from "./projection.js";

export type Channel = "day" | "mafia" | "dead";
export const CHANNELS: Channel[] = ["day", "mafia", "dead"];

export function isChannel(value: string): value is Channel {
  return (CHANNELS as string[]).includes(value);
}

/** Who may read a channel's history and receive its live messages. */
export function canReadChannel(channel: string, viewer: Viewer, _phase: Phase): boolean {
  switch (channel) {
    case "day":
      return true; // open table talk; dead players may spectate
    case "mafia":
      return viewer.isMafia;
    case "dead":
      return viewer.isDead;
    default:
      return false;
  }
}

/** Who may post, and when. Phase-gated so chat matches the game's rhythm. */
export function canPostChannel(channel: string, viewer: Viewer, phase: Phase): boolean {
  switch (channel) {
    case "day":
      return viewer.seatId !== null && !viewer.isDead && phase === "day";
    case "mafia":
      return viewer.isMafia && !viewer.isDead && phase === "night";
    case "dead":
      return viewer.isDead;
    default:
      return false;
  }
}

export interface ChatRow {
  id: string;
  userId: string;
  username: string;
  body: string;
  createdAt: string;
}

export async function postMessage(
  gameId: string,
  channel: Channel,
  userId: string,
  username: string,
  body: string,
): Promise<ChatRow> {
  const { rows } = await query<{ id: string; created_at: string }>(
    `INSERT INTO chat_messages (game_id, channel, user_id, body)
     VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
    [gameId, channel, userId, body],
  );
  const message: ChatRow = {
    id: rows[0]!.id,
    userId,
    username,
    body,
    createdAt: rows[0]!.created_at,
  };
  bus.emitChat({ gameId, channel, message });
  return message;
}

export async function listMessages(
  gameId: string,
  channel: Channel,
  limit = 200,
): Promise<ChatRow[]> {
  const { rows } = await query<{
    id: string;
    user_id: string;
    username: string;
    body: string;
    created_at: string;
  }>(
    `SELECT m.id, m.user_id, u.username, m.body, m.created_at
       FROM chat_messages m JOIN users u ON u.id = m.user_id
      WHERE m.game_id = $1 AND m.channel = $2
      ORDER BY m.id DESC LIMIT $3`,
    [gameId, channel, limit],
  );
  return rows
    .map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      body: r.body,
      createdAt: r.created_at,
    }))
    .reverse();
}
