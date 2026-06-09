import type { FastifyReply, FastifyRequest } from "fastify";
import type { User } from "./auth.js";

declare module "fastify" {
  interface FastifyRequest {
    user: User | null;
  }
}

/** Return the authenticated user or send 401 and return null. */
export function requireUser(req: FastifyRequest, reply: FastifyReply): User | null {
  if (!req.user) {
    reply.code(401).send({ error: "unauthorized" });
    return null;
  }
  return req.user;
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
