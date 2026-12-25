import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { hasFirebaseAdminCredentials } from "@/lib/server/env";
import { errorMessage, guardLiveAdmin, jsonError } from "@/lib/server/http";
import { ensureDeviceRow, setAlertStatus } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;
  if (!hasDatabase()) {
    return jsonError(503, "DATABASE_URL is not configured. Alerts stay local in demo mode.");
  }

  const { id } = await context.params;
  try {
    const device = await ensureDeviceRow();
    const alert = await setAlertStatus(device, id, "acknowledged");
    if (!alert) return jsonError(404, "Alert not found.");

    if (hasFirebaseAdminCredentials()) {
      try {
        const { clearPublicAlertIfMatches } = await import("@/lib/firebase/admin");
        await clearPublicAlertIfMatches(device.publicId, alert.id);
      } catch (error) {
        console.warn("[pulseguard] Could not clear public alert:", errorMessage(error));
      }
    }
    return NextResponse.json({ alert });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}
