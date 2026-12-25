import { loadLocalEnv } from "@/lib/server/load-env";

loadLocalEnv();

import { eq } from "drizzle-orm";
import { closeDb, getDb, hasDatabase } from "@/db/index";
import { alerts, deviceEvents, devices, telemetrySamples } from "@/db/schema";
import { hashPassword } from "@/lib/auth";
import { buildOverviewData } from "@/lib/fixtures";
import {
  createAdminUser,
  deviceRowToSettings,
  ensureDeviceRow,
  findAdminByEmail,
  logDeviceEvent,
} from "@/lib/server/store";

/**
 * Seeds the first-run state:
 *   - the device row (thresholds, public id, patient)
 *   - one caregiver account (ADMIN_EMAIL / ADMIN_PASSWORD, or the local defaults)
 *   - optional 7 days of demo history + the 13 fixture alerts (SEED_DEMO_HISTORY=1)
 *
 * Usage: npm run db:seed
 */

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedAdmin(): Promise<void> {
  const email = (process.env.ADMIN_EMAIL?.trim() || "hamim@pulseguard.local").toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "pulseguard";
  const name = process.env.ADMIN_NAME?.trim() || "Hamim";
  const existing = await findAdminByEmail(email);

  if (existing) {
    console.log(`[pulseguard] Caregiver account already exists: ${existing.email} (${existing.role})`);
    return;
  }

  await createAdminUser({
    email,
    name,
    role: "Primary caregiver",
    passwordHash: hashPassword(password),
  });
  console.log(`[pulseguard] Created caregiver account: ${email}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log("[pulseguard]   Password: pulseguard  (change it by setting ADMIN_PASSWORD, or use your own account)");
  }
}

async function seedDemoHistory(deviceId: string): Promise<void> {
  const db = getDb();
  const row = await ensureDeviceRow();
  const settings = deviceRowToSettings(row);
  const nowMs = Date.now();

  // Idempotent: clear any previous demo rows for this device.
  await db.delete(alerts).where(eq(alerts.deviceId, deviceId));
  await db.delete(telemetrySamples).where(eq(telemetrySamples.deviceId, deviceId));

  const overview = buildOverviewData(nowMs, "7d", settings);
  const demoAlerts = overview.allAlerts;

  for (const alert of demoAlerts) {
    await db
      .insert(alerts)
      .values({
        id: alert.id.startsWith("demo-") ? alert.id : `demo-${alert.id}`,
        deviceId,
        type: alert.type,
        status: alert.status,
        severity: alert.severity,
        triggeredAt: new Date(alert.triggeredAt),
        acknowledgedAt: alert.acknowledgedAt ? new Date(alert.acknowledgedAt) : null,
        resolvedAt: alert.resolvedAt ? new Date(alert.resolvedAt) : null,
        heartRate: alert.heartRate,
        spo2: alert.spo2,
        impactG: alert.impactG ?? null,
        summary: alert.summary,
        note: alert.note,
        context: { source: "seed" },
      })
      .onConflictDoNothing();
  }

  // 1 Hz is overkill for seed history; use one sample every 20 minutes across 7 days.
  const stepMs = 20 * 60 * 1000;
  const series = overview.heartRateSeries;
  const rows: Array<typeof telemetrySamples.$inferInsert> = [];
  let index = 0;
  for (let ts = nowMs - 7 * DAY_MS; ts <= nowMs; ts += stepMs) {
    index += 1;
    const daysAgo = Math.floor((nowMs - ts) / DAY_MS);
    const daySlice = series[Math.max(0, Math.min(series.length - 1, 6 - daysAgo))];
    const baseHr = daySlice && daySlice.average > 0 ? daySlice.average : 78;
    const resting = daySlice && daySlice.resting > 0 ? daySlice.resting : baseHr - 6;
    const wave = Math.sin(index / 7) * 5;
    const heartRate = Math.round(Math.max(56, Math.min(126, baseHr + wave)));
    const spo2 = index % 37 === 0 ? 91 : 96 + (index % 3);
    const movement = index % 29 === 0 ? "motion" : "steady";
    rows.push({
      deviceId,
      recordedAt: new Date(ts),
      heartRate,
      spo2,
      heartRateValid: true,
      spo2Valid: true,
      movementState: movement,
      accelMagnitude: movement === "motion" ? 0.42 : 0.08,
      gyroMagnitude: movement === "motion" ? 18 : 1.5,
      buttonPressed: false,
    });
    void resting;
  }

  for (let offset = 0; offset < rows.length; offset += 250) {
    await db.insert(telemetrySamples).values(rows.slice(offset, offset + 250));
  }

  console.log(
    `[pulseguard] Seeded demo history: ${demoAlerts.length} alerts and ${rows.length} telemetry samples across 7 days.`,
  );
}

async function main(): Promise<void> {
  if (!hasDatabase()) {
    console.error("[pulseguard] DATABASE_URL is not configured. Copy .env.example to .env.local and fill in DATABASE_URL.");
    process.exitCode = 1;
    return;
  }

  try {
    const device = await ensureDeviceRow();
    console.log(`[pulseguard] Device ready: ${device.name} (${device.id}) · public /live/${device.publicId}`);
    await seedAdmin();

    if (process.env.SEED_DEMO_HISTORY === "1" || process.env.SEED_DEMO_HISTORY === "true") {
      await seedDemoHistory(device.id);
    }

    await logDeviceEvent(device.id, "online", "ESP32 reconnected over Wi-Fi").catch(() => undefined);
    console.log("[pulseguard] Seed complete.");
  } finally {
    await closeDb().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("[pulseguard] Seed failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
