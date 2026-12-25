import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { alertStatusSchema, alertTypeSchema, rangeSchema } from "@/lib/contracts";
import { buildDemoAlerts } from "@/lib/fixtures";
import { errorMessage, guardLiveAdmin, jsonError } from "@/lib/server/http";
import { ensureDeviceRow, listAlertRecords } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;

  const url = new URL(request.url);
  const rangeParsed = rangeSchema.safeParse(url.searchParams.get("range") ?? "7d");
  if (!rangeParsed.success) return jsonError(400, "range must be 24h or 7d.");
  const range = rangeParsed.data;

  const statusParam = url.searchParams.get("status");
  const typeParam = url.searchParams.get("type");
  const statusParsed = statusParam ? alertStatusSchema.safeParse(statusParam) : null;
  const typeParsed = typeParam ? alertTypeSchema.safeParse(typeParam) : null;
  if (statusParsed && !statusParsed.success) return jsonError(400, "Invalid status filter.");
  if (typeParsed && !typeParsed.success) return jsonError(400, "Invalid type filter.");

  const nowMs = Date.now();

  if (!hasDatabase()) {
    let alerts = buildDemoAlerts(nowMs);
    const windowMs = range === "24h" ? DAY_MS : 7 * DAY_MS;
    alerts = alerts.filter((alert) => alert.triggeredAt >= nowMs - windowMs);
    if (statusParsed?.success) alerts = alerts.filter((alert) => alert.status === statusParsed.data);
    if (typeParsed?.success) alerts = alerts.filter((alert) => alert.type === typeParsed.data);
    return NextResponse.json({ range, alerts });
  }

  try {
    const device = await ensureDeviceRow();
    const windowMs = range === "24h" ? DAY_MS : 7 * DAY_MS;
    const alerts = await listAlertRecords(device, {
      sinceMs: nowMs - windowMs,
      status: statusParsed?.success ? statusParsed.data : undefined,
      type: typeParsed?.success ? typeParsed.data : undefined,
      limit: 500,
    });
    return NextResponse.json({ range, alerts });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}
