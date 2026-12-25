import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/db/schema";

type PulseGuardDb = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __pulseguardPool?: Pool;
  __pulseguardDb?: PulseGuardDb;
};

export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }
  if (!globalForDb.__pulseguardPool) {
    globalForDb.__pulseguardPool = new Pool({
      connectionString,
      max: 8,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 8_000,
    });
    globalForDb.__pulseguardPool.on("error", (error) => {
      console.error("[pulseguard] PostgreSQL pool error:", error.message);
    });
  }
  return globalForDb.__pulseguardPool;
}

export function getDb(): PulseGuardDb {
  if (!globalForDb.__pulseguardDb) {
    globalForDb.__pulseguardDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__pulseguardDb;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__pulseguardPool) {
    const pool = globalForDb.__pulseguardPool;
    globalForDb.__pulseguardPool = undefined;
    globalForDb.__pulseguardDb = undefined;
    await pool.end();
  }
}

export { schema };
