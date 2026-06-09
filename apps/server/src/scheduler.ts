import { query } from "./db.js";
import { applyCommand } from "./store.js";
import { config } from "./config.js";

/**
 * Durable phase advancement. Phase deadlines live in Postgres (games.phase_ends_at),
 * not in memory, so games survive restarts and idle games cost nothing. We poll
 * for due games and advance them through the same command path players use.
 *
 * Single-instance safe by virtue of Node's single-threaded loop plus the
 * re-entrancy guard. To scale horizontally, claim rows with
 * `FOR UPDATE SKIP LOCKED` before advancing.
 */
let running = false;
let timer: NodeJS.Timeout | null = null;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { rows } = await query<{ id: string }>(
      `SELECT id FROM games
        WHERE status = 'active' AND phase_ends_at IS NOT NULL AND phase_ends_at <= now()
        ORDER BY phase_ends_at ASC
        LIMIT 50`,
    );
    for (const { id } of rows) {
      try {
        await applyCommand(id, { type: "AdvancePhase" });
      } catch (err) {
        console.error(`[scheduler] failed to advance game ${id}:`, err);
      }
    }
  } catch (err) {
    console.error("[scheduler] tick error:", err);
  } finally {
    running = false;
  }
}

export function startScheduler(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), config.schedulerIntervalMs);
  console.log(`[scheduler] polling every ${config.schedulerIntervalMs}ms`);
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
