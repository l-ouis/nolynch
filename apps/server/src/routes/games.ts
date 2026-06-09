import type { FastifyInstance, FastifyReply } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type Command, type GameConfig, IllegalMoveError, getSetup } from "@nolynch/engine";
import { query } from "../db.js";
import { applyCommand, loadState, newGame, NotFoundError } from "../store.js";
import { viewForUser, viewerFor } from "../projection.js";
import { CHANNELS, canReadChannel } from "../chat.js";
import { fillWithBots } from "../botdriver.js";
import { requireUser } from "../http.js";

const createSchema = z.object({
  name: z.string().min(1).max(60),
  setupId: z.string().default("classic"),
  dayLengthSeconds: z.number().int().min(2).max(604800).default(86400),
  nightLengthSeconds: z.number().int().min(2).max(604800).default(43200),
  revealRoleOnDeath: z.boolean().default(true),
  allowSelfProtect: z.boolean().default(false),
});

/** Run a game command, translating engine/store errors into HTTP responses. */
async function runOrReply(
  gameId: string,
  command: Command,
  reply: FastifyReply,
): Promise<boolean> {
  try {
    await applyCommand(gameId, command);
    return true;
  } catch (err) {
    if (err instanceof IllegalMoveError) reply.code(400).send({ error: err.message });
    else if (err instanceof NotFoundError) reply.code(404).send({ error: "game not found" });
    else throw err;
    return false;
  }
}

export async function gameRoutes(app: FastifyInstance) {
  // List joinable lobbies and in-progress games.
  app.get("/games", async (_req, reply) => {
    const { rows } = await query(
      `SELECT g.id, g.name, g.status, g.phase, g.day, g.winner, g.phase_ends_at,
              g.config, COUNT(e.id) FILTER (WHERE e.type = 'PlayerJoined') -
              COUNT(e.id) FILTER (WHERE e.type = 'PlayerLeft') AS player_count
         FROM games g LEFT JOIN game_events e ON e.game_id = g.id
        GROUP BY g.id
        ORDER BY g.created_at DESC
        LIMIT 50`,
    );
    return reply.send({ games: rows });
  });

  app.post("/games", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
    if (!getSetup(parsed.data.setupId))
      return reply.code(400).send({ error: "unknown setup" });

    const config: GameConfig = {
      setupId: parsed.data.setupId,
      dayLengthSeconds: parsed.data.dayLengthSeconds,
      nightLengthSeconds: parsed.data.nightLengthSeconds,
      revealRoleOnDeath: parsed.data.revealRoleOnDeath,
      allowSelfProtect: parsed.data.allowSelfProtect,
    };
    const gameId = await newGame(parsed.data.name, config, user.id);
    // Creator auto-joins.
    await runOrReply(gameId, { type: "JoinGame", userId: user.id, name: user.username, playerId: `p_${randomUUID()}` }, reply);
    return reply.send({ id: gameId });
  });

  // Per-viewer game view: hidden roles stay hidden.
  app.get<{ Params: { id: string } }>("/games/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const state = await loadState(req.params.id);
    if (!state) return reply.code(404).send({ error: "game not found" });

    const meta = await query<{ name: string; phase_ends_at: string | null }>(
      "SELECT name, phase_ends_at FROM games WHERE id = $1",
      [req.params.id],
    );
    const viewer = viewerFor(state, user.id);
    const channels = CHANNELS.filter((c) => canReadChannel(c, viewer, state.phase));
    return reply.send({
      game: { id: req.params.id, name: meta.rows[0]?.name, phaseEndsAt: meta.rows[0]?.phase_ends_at },
      view: viewForUser(state, user.id),
      channels,
    });
  });

  // Filtered activity log for reconstructing the room on load.
  app.get<{ Params: { id: string } }>("/games/:id/events", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const state = await loadState(req.params.id);
    if (!state) return reply.code(404).send({ error: "game not found" });
    const { rows } = await query<{ payload: import("@nolynch/engine").GameEvent; created_at: string }>(
      "SELECT payload, created_at FROM game_events WHERE game_id = $1 ORDER BY seq ASC",
      [req.params.id],
    );
    const viewer = viewerFor(state, user.id);
    const { canSee } = await import("../projection.js");
    // Stamp each event with its creation time so the client can interleave it
    // with chat in one chronological thread.
    const events = rows
      .filter((r) => canSee(r.payload, viewer))
      .map((r) => ({ ...r.payload, at: r.created_at }));
    return reply.send({ events });
  });

  // --- Player commands ---------------------------------------------------

  app.post<{ Params: { id: string } }>("/games/:id/join", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    if (await runOrReply(req.params.id, { type: "JoinGame", userId: user.id, name: user.username, playerId: `p_${randomUUID()}` }, reply))
      return reply.send({ ok: true });
  });

  app.post<{ Params: { id: string } }>("/games/:id/leave", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    if (await runOrReply(req.params.id, { type: "LeaveGame", userId: user.id }, reply))
      return reply.send({ ok: true });
  });

  const fillSchema = z.object({ count: z.number().int().min(1).max(20).default(4) });
  app.post<{ Params: { id: string } }>("/games/:id/fill-bots", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = fillSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "invalid count" });
    try {
      const added = await fillWithBots(req.params.id, parsed.data.count);
      return reply.send({ added });
    } catch (err) {
      if (err instanceof IllegalMoveError) return reply.code(400).send({ error: err.message });
      if (err instanceof NotFoundError) return reply.code(404).send({ error: "game not found" });
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>("/games/:id/start", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    if (await runOrReply(req.params.id, { type: "StartGame" }, reply))
      return reply.send({ ok: true });
  });

  const voteSchema = z.object({ targetId: z.string() });
  app.post<{ Params: { id: string } }>("/games/:id/vote", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = voteSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "targetId required" });
    const target = parsed.data.targetId === "nolynch" ? "nolynch" : parsed.data.targetId;
    if (await runOrReply(req.params.id, { type: "CastVote", userId: user.id, targetId: target }, reply))
      return reply.send({ ok: true });
  });

  app.delete<{ Params: { id: string } }>("/games/:id/vote", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    if (await runOrReply(req.params.id, { type: "ClearVote", userId: user.id }, reply))
      return reply.send({ ok: true });
  });

  const actionSchema = z.object({ actionId: z.string(), targetId: z.string().nullable() });
  app.post<{ Params: { id: string } }>("/games/:id/night-action", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "actionId and targetId required" });
    if (
      await runOrReply(
        req.params.id,
        { type: "SubmitNightAction", userId: user.id, actionId: parsed.data.actionId, targetId: parsed.data.targetId },
        reply,
      )
    )
      return reply.send({ ok: true });
  });
}
