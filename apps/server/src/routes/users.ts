import type { FastifyInstance } from "fastify";
import { query } from "../db.js";

/** Public profile + aggregate stats, derived entirely from game_results. */
export async function userRoutes(app: FastifyInstance) {
  app.get<{ Params: { username: string } }>("/users/:username", async (req, reply) => {
    const { rows: userRows } = await query<{ id: string; username: string; created_at: string }>(
      "SELECT id, username, created_at FROM users WHERE username = $1",
      [req.params.username],
    );
    const user = userRows[0];
    if (!user) return reply.code(404).send({ error: "user not found" });

    const { rows: agg } = await query<{
      games_played: string;
      wins: string;
      survivals: string;
      town_games: string;
      mafia_games: string;
    }>(
      `SELECT COUNT(*)                                   AS games_played,
              COUNT(*) FILTER (WHERE won)                AS wins,
              COUNT(*) FILTER (WHERE survived)           AS survivals,
              COUNT(*) FILTER (WHERE alignment='town')   AS town_games,
              COUNT(*) FILTER (WHERE alignment='mafia')  AS mafia_games
         FROM game_results WHERE user_id = $1`,
      [user.id],
    );

    const { rows: recent } = await query(
      `SELECT r.game_id, g.name, r.role_id, r.alignment, r.won, r.survived, r.created_at
         FROM game_results r JOIN games g ON g.id = r.game_id
        WHERE r.user_id = $1
        ORDER BY r.created_at DESC LIMIT 20`,
      [user.id],
    );

    const a = agg[0]!;
    const played = Number(a.games_played);
    return reply.send({
      user: { username: user.username, joinedAt: user.created_at },
      stats: {
        gamesPlayed: played,
        wins: Number(a.wins),
        winRate: played ? Number(a.wins) / played : 0,
        survivals: Number(a.survivals),
        townGames: Number(a.town_games),
        mafiaGames: Number(a.mafia_games),
      },
      recent,
    });
  });
}
