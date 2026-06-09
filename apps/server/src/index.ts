import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { config } from "./config.js";
import { migrate } from "./migrate.js";
import { bearerFrom, userForToken } from "./auth.js";
import { authRoutes } from "./routes/auth.js";
import { gameRoutes } from "./routes/games.js";
import { chatRoutes } from "./routes/chat.js";
import { userRoutes } from "./routes/users.js";
import { metaRoutes } from "./routes/meta.js";
import { registerRealtime } from "./realtime.js";
import { startScheduler, stopScheduler } from "./scheduler.js";
import { registerBotDriver } from "./botdriver.js";
import { pool } from "./db.js";

async function main() {
  await migrate();

  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });
  await app.register(cors, { origin: true, credentials: true });
  await app.register(websocket);

  // Treat an empty JSON body as `undefined` so no-payload POSTs (join, start,
  // leave) don't 400 on a stray application/json content-type.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const text = body as string;
    if (!text || text.trim() === "") return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch (err) {
      done(err as Error);
    }
  });

  // Attach the authenticated user (if any) to every request.
  app.decorateRequest("user", null);
  app.addHook("onRequest", async (req) => {
    req.user = await userForToken(bearerFrom(req.headers.authorization));
  });

  app.get("/health", async () => ({ ok: true }));

  await app.register(authRoutes);
  await app.register(gameRoutes);
  await app.register(chatRoutes);
  await app.register(userRoutes);
  await app.register(metaRoutes);
  registerRealtime(app);
  registerBotDriver();

  startScheduler();

  await app.listen({ port: config.port, host: config.host });
  app.log.info(`nolynch server listening on ${config.host}:${config.port}`);

  const shutdown = async () => {
    stopScheduler();
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
