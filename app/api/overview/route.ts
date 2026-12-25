import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { rangeSchema } from "@/lib/contracts";
import { buildOverviewData } from "@/lib/fixtures";
import { errorMessage, guardLiveAdmin, jsonError } from "@/lib/server/http";
import { ensureDeviceRow, getLiveOverview } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;

  const url = new URL(request.url);
  const parsed = rangeSchema.safeParse(url.searchParams.get("range") ?? "7d");
  if (!parsed.success) {
    return jsonError(400, "range must be 24h or 7d.");
  }
  const range = parsed.data;
  const nowMs = Date.now();

  if (!hasDatabase()) {
    // Fixture fallback keeps the UI usable before PostgreSQL is wired up.
    return NextResponse.json(buildOverviewData(nowMs, range));
  }

  try {
    const device = await ensureDeviceRow();
    const overview = await getLiveOverview(device, range, nowMs);
    return NextResponse.json(overview);
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}
