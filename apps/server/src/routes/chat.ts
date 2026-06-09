import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loadState } from "../store.js";
import { viewerFor } from "../projection.js";
import { canPostChannel, canReadChannel, isChannel, listMessages, postMessage } from "../chat.js";
import { requireUser } from "../http.js";

export async function chatRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { channel?: string } }>(
    "/games/:id/chat",
    async (req, reply) => {
      const user = requireUser(req, reply);
      if (!user) return;
      const channel = req.query.channel ?? "day";
      if (!isChannel(channel)) return reply.code(400).send({ error: "unknown channel" });

      const state = await loadState(req.params.id);
      if (!state) return reply.code(404).send({ error: "game not found" });
      const viewer = viewerFor(state, user.id);
      if (!canReadChannel(channel, viewer, state.phase))
        return reply.code(403).send({ error: "no access to that channel" });

      return reply.send({ channel, messages: await listMessages(req.params.id, channel) });
    },
  );

  // Generous max so shared casebooks (encoded notes + evidence) fit.
  const postSchema = z.object({ channel: z.string(), body: z.string().min(1).max(40000) });
  app.post<{ Params: { id: string } }>("/games/:id/chat", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return;
    const parsed = postSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "channel and body required" });
    const { channel, body } = parsed.data;
    if (!isChannel(channel)) return reply.code(400).send({ error: "unknown channel" });

    const state = await loadState(req.params.id);
    if (!state) return reply.code(404).send({ error: "game not found" });
    const viewer = viewerFor(state, user.id);
    if (!canPostChannel(channel, viewer, state.phase))
      return reply.code(403).send({ error: "you cannot post here right now" });

    const message = await postMessage(req.params.id, channel, user.id, user.username, body);
    return reply.send({ message });
  });
}
