import type { RoleDef } from "./types.js";

/**
 * The MVP role set. Each is pure data plus a small declarative resolver.
 * Adding a role to the game is as simple as appending one of these and
 * referencing its id from a setup.
 */

export const villager: RoleDef = {
  id: "villager",
  name: "Villager",
  alignment: "town",
  description:
    "A plain townsperson. No night action — your power is your voice and your vote.",
};

export const doctor: RoleDef = {
  id: "doctor",
  name: "Doctor",
  alignment: "town",
  description: "Each night, protect one player from being killed.",
  nightAbility: {
    id: "protect",
    priority: 10,
    validateTarget(actor, targetId, state) {
      if (!targetId) return "Choose someone to protect.";
      const target = state.players.find((p) => p.id === targetId);
      if (!target || !target.alive) return "That target is not a living player.";
      if (targetId === actor.id && !state.config.allowSelfProtect)
        return "You cannot protect yourself.";
      return null;
    },
    resolve(_actorId, targetId, ctx) {
      if (targetId) {
        ctx.protectedPlayers.add(targetId);
        ctx.events.push({
          type: "PlayerProtected",
          playerId: targetId,
          day: ctx.state.day,
          visibility: "dead", // visible post-game / to graveyard, not publicly live
        });
      }
    },
  },
};

export const cop: RoleDef = {
  id: "cop",
  name: "Cop",
  alignment: "town",
  description:
    "Each night, investigate one player and learn whether they read as Mafia or Town.",
  nightAbility: {
    id: "investigate",
    priority: 30,
    validateTarget(actor, targetId, state) {
      if (!targetId) return "Choose someone to investigate.";
      if (targetId === actor.id) return "You cannot investigate yourself.";
      const target = state.players.find((p) => p.id === targetId);
      if (!target || !target.alive) return "That target is not a living player.";
      return null;
    },
    resolve(actorId, targetId, ctx) {
      if (!targetId) return;
      const target = ctx.state.players.find((p) => p.id === targetId);
      if (!target || !target.roleId) return;
      const role = ROLE_REGISTRY[target.roleId];
      const result = role?.appearsAs
        ? role.appearsAs(target, ctx.state)
        : role?.alignment === "mafia"
          ? "mafia"
          : "town";
      ctx.events.push({
        type: "InvestigationResult",
        copId: actorId,
        targetId,
        result,
        day: ctx.state.day,
        visibility: { player: actorId },
      });
    },
  },
};

export const mafioso: RoleDef = {
  id: "mafioso",
  name: "Mafioso",
  alignment: "mafia",
  description:
    "You know your fellow Mafia. Each night, conspire to kill one player. Win when the Mafia reach parity with the Town.",
  nightAbility: {
    id: "kill",
    priority: 20,
    faction: "mafia",
    validateTarget(actor, targetId, state) {
      if (!targetId) return "Choose someone to kill.";
      const target = state.players.find((p) => p.id === targetId);
      if (!target || !target.alive) return "That target is not a living player.";
      const targetRole = target.roleId ? ROLE_REGISTRY[target.roleId] : null;
      if (targetRole?.alignment === "mafia") return "You cannot target your own faction.";
      return null;
    },
    resolve(actorId, targetId, ctx) {
      if (targetId) ctx.kills.push({ targetId, sourceId: actorId });
    },
  },
};

/** All known roles, keyed by id. Extend by adding entries here. */
export const ROLE_REGISTRY: Record<string, RoleDef> = {
  [villager.id]: villager,
  [doctor.id]: doctor,
  [cop.id]: cop,
  [mafioso.id]: mafioso,
};

export function getRole(id: string): RoleDef | undefined {
  return ROLE_REGISTRY[id];
}
