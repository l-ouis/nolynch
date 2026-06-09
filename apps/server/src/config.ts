export const config = {
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? "0.0.0.0",
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://nolynch:nolynch@localhost:5432/nolynch",
  /** How often the phase scheduler polls for due games, in ms. */
  schedulerIntervalMs: Number(process.env.SCHEDULER_INTERVAL_MS ?? 3000),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
};
