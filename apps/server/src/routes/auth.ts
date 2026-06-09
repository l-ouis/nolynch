import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { query } from "../db.js";
import { createSession, hashPassword, verifyPassword } from "../auth.js";

const credentials = z.object({
  username: z.string().min(2).max(24).regex(/^[a-zA-Z0-9_]+$/, "letters, numbers, underscore only"),
  password: z.string().min(6).max(128),
});

export async function authRoutes(app: FastifyInstance) {
  app.post("/auth/register", async (req, reply) => {
    const parsed = credentials.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });
    const { username, password } = parsed.data;

    const existing = await query("SELECT 1 FROM users WHERE username = $1", [username]);
    if (existing.rowCount) return reply.code(409).send({ error: "username taken" });

    const hash = await hashPassword(password);
    const { rows } = await query<{ id: string }>(
      "INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id",
      [username, hash],
    );
    const userId = rows[0]!.id;
    const token = await createSession(userId);
    return reply.send({ token, user: { id: userId, username } });
  });

  app.post("/auth/login", async (req, reply) => {
    const parsed = credentials.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid credentials" });
    const { username, password } = parsed.data;

    const { rows } = await query<{ id: string; password_hash: string }>(
      "SELECT id, password_hash FROM users WHERE username = $1",
      [username],
    );
    const row = rows[0];
    if (!row || !(await verifyPassword(password, row.password_hash)))
      return reply.code(401).send({ error: "invalid credentials" });

    const token = await createSession(row.id);
    return reply.send({ token, user: { id: row.id, username } });
  });

  app.get("/me", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthorized" });
    return reply.send({ user: req.user });
  });
}
