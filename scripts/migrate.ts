import { loadLocalEnv } from "@/lib/server/load-env";

loadLocalEnv();

import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

/**
 * Applies every SQL migration in db/migrations to DATABASE_URL.
 * Usage: npm run db:migrate
 */

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error("[pulseguard] DATABASE_URL is not configured. Copy .env.example to .env.local and fill in DATABASE_URL.");
    process.exitCode = 1;
    return;
  }

  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: resolve(process.cwd(), "db", "migrations") });
    console.log("[pulseguard] Database migrations applied.");
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("[pulseguard] Migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
