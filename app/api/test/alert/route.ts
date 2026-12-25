import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import type { EngineAlertDraft } from "@/lib/alert-engine";
import { sanitizePublicAlert } from "@/lib/contracts";
import { testAlertSchema } from "@/lib/contracts";
import { hasFirebaseAdminCredentials } from "@/lib/server/env";
import { errorMessage, guardLiveAdmin, jsonError } from "@/lib/server/http";
import { buildAlertPushPayload, sendPushToAll } from "@/lib/server/push";
import { createAlertFromDraft, ensureDeviceRow, logDeviceEvent } from "@/lib/server/store";
import type { AlertType } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Raises a real test alert through the full pipeline: PostgreSQL row, public
 * RTDB projection (when public sharing is on) and Web Push to every subscriber.
 * Use it from the device settings drill or with curl:
 *   curl -X POST http://localhost:3000/api/test/alert -H "Content-Type: application/json" -d '{"type":"fall"}'
 */

function buildTestDraft(type: Exclude<AlertType, "offline">, nowMs: number, patientName: string): EngineAlertDraft {
  const id = `test-${randomUUID()}`;
  switch (type) {
    case "fall":
      return {
        id,
        type,
        severity: "critical",
        triggeredAt: nowMs,
        heartRate: 104,
        spo2: 94,
        impactG: 2.7,
        summary: "Impact 2.7 g · fall pattern",
        note: `Test drill: simulated fall detected by the MPU6050 for ${patientName}. No action is needed.`,
        context: { source: "test", accelMagnitude: 2.7, gyroMagnitude: 180, movementState: "impact" },
      };
    case "abnormal_hr":
      return {
        id,
        type,
        severity: "warning",
        triggeredAt: nowMs,
        heartRate: 134,
        spo2: 96,
        impactG: null,
        summary: "HR 134 bpm for 10 seconds",
        note: `Test drill: heart rate stayed above the 120 bpm limit for 10 seconds (${patientName}).`,
        context: { source: "test", above: true, limit: 120, sustainedSeconds: 10 },
      };
    case "low_spo2":
      return {
        id,
        type,
        severity: "warning",
        triggeredAt: nowMs,
        heartRate: 82,
        spo2: 89,
        impactG: null,
        summary: "SpO₂ 89% for 10 seconds",
        note: `Test drill: ${patientName}'s oxygen saturation stayed below the 92% limit for 10 seconds.`,
        context: { source: "test", limit: 92, sustainedSeconds: 10 },
      };
    case "button":
    default:
      return {
        id,
        type: "button",
        severity: "warning",
        triggeredAt: nowMs,
        heartRate: 88,
        spo2: 97,
        impactG: null,
        summary: "Pushbutton pressed",
        note: "Test drill: the physical SOS pushbutton on the device was pressed.",
        context: { source: "test", pushbutton: true },
      };
  }
}

export async function POST(request: Request) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;
  if (!hasDatabase()) {
    return jsonError(503, "DATABASE_URL is not configured. Use the in-browser drill tiles in demo mode.");
  }

  let body: unknown = { type: "button" };
  try {
    const text = await request.text();
    body = text.trim().length > 0 ? JSON.parse(text) : { type: "button" };
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }
  const parsed = testAlertSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Unsupported test alert type.");

  try {
    const device = await ensureDeviceRow();
    const draft = buildTestDraft(parsed.data.type, Date.now(), device.patientName);
    const alert = await createAlertFromDraft(device, draft);
    await logDeviceEvent(device.id, "test", `Test ${parsed.data.type} alert raised`).catch(() => undefined);

    let publicPublished = false;
    if (device.publicEnabled && hasFirebaseAdminCredentials()) {
      try {
        const { publishPublicAlert } = await import("@/lib/firebase/admin");
        await publishPublicAlert(device.publicId, sanitizePublicAlert(alert));
        publicPublished = true;
      } catch (error) {
        console.warn("[pulseguard] Could not publish test alert publicly:", errorMessage(error));
      }
    }

    const push = await sendPushToAll(buildAlertPushPayload(alert)).catch((error: unknown) => ({
      sent: 0,
      failed: 0,
      skipped: true,
      reason: errorMessage(error),
    }));

    return NextResponse.json({ alert, publicPublished, push });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}
