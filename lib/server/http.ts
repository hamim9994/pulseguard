import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { getAdminSession, type AdminSession } from "@/lib/auth";
import { isLiveMode } from "@/lib/server/env";

export function jsonError(status: number, error: string, details?: unknown): NextResponse {
  return NextResponse.json(details === undefined ? { error } : { error, details }, { status });
}

/**
 * Returns the admin session, or a 401 NextResponse that the caller should return.
 * In demo mode the dashboard stays open, so cookie checks only apply in live mode.
 */
export async function requireAdmin(): Promise<{ session: AdminSession } | NextResponse> {
  const session = await getAdminSession();
  if (!session) {
    return jsonError(401, "Sign in as a caregiver to continue.");
  }
  return { session };
}

/**
 * Live mode with a database enforces the caregiver session. Demo mode (and live
 * mode running on fixture fallbacks without DATABASE_URL) stays open for evaluation.
 * Returns a 401 NextResponse when the request must stop, otherwise null.
 */
export async function guardLiveAdmin(): Promise<NextResponse | null> {
  if (isLiveMode() && hasDatabase()) {
    const auth = await requireAdmin();
    if (auth instanceof NextResponse) return auth;
  }
  return null;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected server error.";
}
