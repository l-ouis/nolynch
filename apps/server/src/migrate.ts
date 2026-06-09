import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { pool } from "./db.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Apply schema.sql. Idempotent (everything is CREATE ... IF NOT EXISTS). */
export async function migrate(): Promise<void> {
  const sql = await readFile(join(here, "schema.sql"), "utf8");
  await pool.query(sql);
}

// Allow `npm run migrate` to run this directly.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  migrate()
    .then(() => {
      console.log("migrated");
      return pool.end();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
