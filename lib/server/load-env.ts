import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Loads .env.local then .env for standalone Node scripts (worker, migrate, seed).
 * Next.js does this automatically for the web app; variables already present in
 * the process environment take precedence.
 */
export function loadLocalEnv(): void {
  for (const file of [".env.local", ".env"]) {
    const path = resolve(process.cwd(), file);
    if (!existsSync(path)) continue;
    try {
      process.loadEnvFile(path);
    } catch (error) {
      console.warn(`[pulseguard] Could not load ${file}:`, error instanceof Error ? error.message : error);
    }
  }
}
