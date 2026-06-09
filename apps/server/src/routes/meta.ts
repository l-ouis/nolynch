import type { FastifyInstance } from "fastify";
import { ROLE_REGISTRY, SETUP_REGISTRY } from "@nolynch/engine";

/** Static catalog endpoints so the client renders role/setup info from the
 *  engine as the single source of truth (no duplicated game data in the UI). */
export async function metaRoutes(app: FastifyInstance) {
  app.get("/roles", async () => ({
    roles: Object.values(ROLE_REGISTRY).map((r) => ({
      id: r.id,
      name: r.name,
      alignment: r.alignment,
      description: r.description,
      hasNightAction: Boolean(r.nightAbility),
      nightActionId: r.nightAbility?.id ?? null,
    })),
  }));

  app.get("/setups", async () => ({
    setups: Object.values(SETUP_REGISTRY).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      minPlayers: s.minPlayers,
      maxPlayers: s.maxPlayers,
    })),
  }));
}
