import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { devicePatchSchema } from "@/lib/contracts";
import { DEFAULT_DEVICE } from "@/lib/fixtures";
import { hasFirebaseAdminCredentials } from "@/lib/server/env";
import { errorMessage, guardLiveAdmin, jsonError } from "@/lib/server/http";
import {
  deviceRowToSettings,
  ensureDeviceRow,
  logDeviceEvent,
  updateDeviceSettings,
} from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await guardLiveAdmin();
  if (guard) return guard;
  if (!hasDatabase()) {
    return NextResponse.json({ device: DEFAULT_DEVICE, source: "fixture" });
  }
  try {
    const row = await ensureDeviceRow();
    return NextResponse.json({ device: deviceRowToSettings(row), source: "database" });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}

export async function PATCH(request: Request) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;
  if (!hasDatabase()) {
    return jsonError(503, "DATABASE_URL is not configured. Device settings cannot be saved in demo mode.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }
  const parsed = devicePatchSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return jsonError(400, issue?.message ?? "Invalid device settings.", parsed.error.flatten());
  }

  try {
    const current = await ensureDeviceRow();
    const updated = await updateDeviceSettings(current, parsed.data);

    const changes: string[] = [];
    if (parsed.data.name !== undefined && parsed.data.name !== current.name) changes.push("device name");
    if (parsed.data.patientName !== undefined && parsed.data.patientName !== current.patientName) {
      changes.push("monitored person");
    }
    if (parsed.data.thresholds !== undefined) changes.push("alert thresholds");
    if (parsed.data.publicEnabled !== undefined && parsed.data.publicEnabled !== current.publicEnabled) {
      changes.push(parsed.data.publicEnabled ? "public sharing enabled" : "public sharing disabled");
    }
    if (changes.length > 0) {
      await logDeviceEvent(updated.id, "settings", `Updated ${changes.join(", ")}`).catch(() => undefined);
    }

    const warnings: string[] = [];
    if (hasFirebaseAdminCredentials() && (parsed.data.publicEnabled !== undefined || parsed.data.thresholds !== undefined)) {
      try {
        const { clearPublicAlertIfMatches, publishPublicAlert, setPublicChannelEnabled } = await import(
          "@/lib/firebase/admin"
        );
        if (parsed.data.publicEnabled !== undefined) {
          await setPublicChannelEnabled(updated.publicId, updated.publicEnabled);
          if (!updated.publicEnabled) {
            const active = await ensureNoPublicAlert(updated.publicId, clearPublicAlertIfMatches, publishPublicAlert);
            if (active) warnings.push("Could not fully clear the public alert channel.");
          }
        }
      } catch (error) {
        warnings.push(`Saved to PostgreSQL, but Firebase sync failed: ${errorMessage(error)}`);
      }
    }

    return NextResponse.json({ device: deviceRowToSettings(updated), warnings });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}

async function ensureNoPublicAlert(
  publicId: string,
  clearMatching: (publicId: string, alertId: string) => Promise<void>,
  publish: (publicId: string, alert: Record<string, unknown> | null) => Promise<void>,
): Promise<boolean> {
  try {
    // Clearing unconditionally is safe here: sharing was just disabled.
    await publish(publicId, null);
    void clearMatching;
    return false;
  } catch {
    return true;
  }
}
