import { loadLocalEnv } from "@/lib/server/load-env";

loadLocalEnv();

import { randomUUID } from "node:crypto";
import type { AlertRow, DeviceRow } from "@/db/schema";
import { closeDb, hasDatabase } from "@/db/index";
import {
  createEngineState,
  evaluateOffline,
  evaluateTelemetry,
  type EngineAlertDraft,
  type EngineDevice,
  type EngineState,
  type EngineThresholds,
} from "@/lib/alert-engine";
import {
  normalizeTelemetry,
  sanitizePublicAlert,
  sanitizePublicLive,
  type NormalizedTelemetry,
} from "@/lib/contracts";
import {
  clearPublicAlertIfMatches,
  getAdminApp,
  getAdminDatabase,
  hasFirebaseAdminCredentials,
  publishPublicAlert,
  publishPublicLive,
} from "@/lib/firebase/admin";
import {
  getDeviceId,
  getFirebaseDatabaseUrl,
  getOfflineAfterSeconds,
  getTelemetryBatchMs,
  isLiveMode,
} from "@/lib/server/env";
import { buildAlertPushPayload, sendPushToAll } from "@/lib/server/push";
import {
  createAlertFromDraft,
  ensureDeviceRow,
  getDeviceRowById,
  getLatestOpenOfflineAlert,
  insertTelemetrySamples,
  logDeviceEvent,
  resolveOpenOfflineAlerts,
  type TelemetryInsert,
} from "@/lib/server/store";
import type { LiveSnapshot } from "@/lib/types";

/**
 * PulseGuard telemetry worker.
 *
 *   ESP32 ──► RTDB /devices/{deviceId}/live ──► worker ──► alert engine
 *                                                    ├────► PostgreSQL (samples + alerts)
 *                                                    ├────► RTDB /public/{publicId}/live|alert (sanitized)
 *                                                    └────► Web Push (caregiver browsers)
 *
 * Run with: npm run worker
 */

const WATCHDOG_INTERVAL_MS = 5_000;
const DEVICE_REFRESH_MS = 2_000;
const LIVE_PUBLISH_MIN_INTERVAL_MS = 750;

function thresholdsFromRow(row: DeviceRow): EngineThresholds {
  return {
    hrLow: row.hrLow,
    hrHigh: row.hrHigh,
    spo2Low: row.spo2Low,
    fallImpactG: row.fallImpactG,
    sustainedSeconds: row.sustainedSeconds,
    cooldownSeconds: row.cooldownSeconds,
  };
}

function engineDeviceFromRow(row: DeviceRow): EngineDevice {
  return { name: row.name, patientName: row.patientName, patientInitials: row.patientInitials };
}

function offlineSecondsFor(row: DeviceRow): number {
  return Math.max(5, row.offlineAfterSeconds || getOfflineAfterSeconds(60));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Device timestamp (ms) from raw RTDB data, or null when absent/invalid. */
function deviceTimestampMs(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const value = obj.updatedAt ?? obj.updated_at ?? obj.recordedAt;
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

async function main(): Promise<void> {
  if (!hasDatabase()) {
    console.error(
      "[pulseguard] DATABASE_URL is not configured. Copy .env.example to .env.local, point DATABASE_URL at PostgreSQL, then run `npm run db:migrate` and `npm run db:seed`.",
    );
    process.exitCode = 1;
    return;
  }
  if (!hasFirebaseAdminCredentials()) {
    console.error(
      "[pulseguard] Firebase Admin credentials are missing. Set FIREBASE_SERVICE_ACCOUNT_PATH (or FIREBASE_SERVICE_ACCOUNT_JSON / GOOGLE_APPLICATION_CREDENTIALS), or FIREBASE_DATABASE_EMULATOR_HOST for local emulator testing.",
    );
    process.exitCode = 1;
    return;
  }
  if (!isLiveMode()) {
    console.warn(
      "[pulseguard] NEXT_PUBLIC_DATA_MODE is not \"live\". The worker will still process telemetry, but the web app stays in demo mode until you set NEXT_PUBLIC_DATA_MODE=live and rebuild.",
    );
  }

  const deviceId = getDeviceId();
  let deviceRow = await ensureDeviceRow();
  const databaseUrl = getFirebaseDatabaseUrl();
  console.log(`[pulseguard] Worker starting`);
  console.log(`[pulseguard]   Database:  ${process.env.DATABASE_URL?.replace(/:[^:@/]+@/, ":****@")}`);
  console.log(`[pulseguard]   RTDB:      ${databaseUrl}`);
  console.log(`[pulseguard]   Device:    /devices/${deviceId}/live → ${deviceRow.name} (${deviceRow.id})`);
  console.log(`[pulseguard]   Public:    ${deviceRow.publicEnabled ? `/public/${deviceRow.publicId}` : "sharing disabled"}`);
  console.log(
    `[pulseguard]   VAPID:     ${process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? "configured" : "not configured (Web Push skipped)"}`,
  );

  const database = getAdminDatabase();
  const liveRef = database.ref(`devices/${deviceId}/live`);

  let engineState: EngineState = createEngineState();
  let lastDeviceRefresh = 0;
  let lastLiveSnapshot: LiveSnapshot | null = null;
  let lastLivePublishAt = 0;
  let publicAlertId: string | null = null;
  let shuttingDown = false;

  /* ------------------------------ Sample buffer ------------------------------ */

  let sampleBuffer: TelemetryInsert[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const batchMs = getTelemetryBatchMs(2000);

  async function flushSamples(): Promise<void> {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (sampleBuffer.length === 0) return;
    const batch = sampleBuffer;
    sampleBuffer = [];
    try {
      await insertTelemetrySamples(deviceRow.id, batch);
    } catch (error) {
      console.error(`[pulseguard] Could not persist ${batch.length} telemetry sample(s):`, errorText(error));
    }
  }

  function scheduleFlush(): void {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      enqueue("flush", flushSamples);
    }, batchMs);
  }

  /* ------------------------------- Device cache ------------------------------ */

  async function refreshDevice(force = false): Promise<DeviceRow> {
    if (!force && Date.now() - lastDeviceRefresh < DEVICE_REFRESH_MS) return deviceRow;
    try {
      const row = (await getDeviceRowById(deviceId)) ?? (await ensureDeviceRow());
      deviceRow = row;
      lastDeviceRefresh = Date.now();
    } catch (error) {
      console.warn("[pulseguard] Could not refresh device settings:", errorText(error));
    }
    return deviceRow;
  }

  /* ------------------------------ Public channel ----------------------------- */

  async function publishLive(row: DeviceRow, snapshot: LiveSnapshot, force = false): Promise<void> {
    if (!row.publicEnabled) return;
    const now = Date.now();
    if (!force && now - lastLivePublishAt < LIVE_PUBLISH_MIN_INTERVAL_MS) return;
    lastLivePublishAt = now;
    try {
      await publishPublicLive(row.publicId, sanitizePublicLive(snapshot));
    } catch (error) {
      console.warn("[pulseguard] Could not publish live snapshot:", errorText(error));
    }
  }

  function buildSnapshot(telemetry: NormalizedTelemetry, nowMs: number, online: boolean): LiveSnapshot {
    return {
      heartRate: telemetry.heartRate,
      spo2: telemetry.spo2,
      heartRateValid: telemetry.heartRateValid,
      spo2Valid: telemetry.spo2Valid,
      movementState: telemetry.movementState,
      accelMagnitude: telemetry.accelMagnitude,
      online,
      updatedAt: nowMs,
    };
  }

  /* --------------------------------- Alerts ---------------------------------- */

  async function raiseDrafts(row: DeviceRow, drafts: EngineAlertDraft[]): Promise<string | null> {
    let lastPublishedId: string | null = null;
    for (const draft of drafts) {
      let alert;
      try {
        alert = await createAlertFromDraft(row, draft);
      } catch (error) {
        console.error(`[pulseguard] Could not persist ${draft.type} alert:`, errorText(error));
        continue;
      }
      console.log(
        `[alert] ${alert.severity.toUpperCase()} ${alert.type} · ${alert.summary} · ${alert.heartRate} bpm · ${alert.spo2}% SpO₂ (${alert.id})`,
      );

      if (row.publicEnabled) {
        try {
          await publishPublicAlert(row.publicId, sanitizePublicAlert(alert));
          lastPublishedId = alert.id;
        } catch (error) {
          console.warn("[pulseguard] Could not publish public alert:", errorText(error));
        }
      }

      try {
        const push = await sendPushToAll(buildAlertPushPayload(alert));
        if (push.sent > 0) console.log(`[push] Sent ${push.sent} notification(s) for ${alert.id}`);
        if (push.failed > 0) console.warn(`[push] ${push.failed} notification(s) failed for ${alert.id}`);
      } catch (error) {
        console.warn("[pulseguard] Web Push error:", errorText(error));
      }
    }
    return lastPublishedId;
  }

  /* -------------------------------- Telemetry -------------------------------- */

  async function handleStaleInitialSnapshot(
    telemetry: NormalizedTelemetry,
    deviceTs: number | null,
    row: DeviceRow,
    nowMs: number,
    offlineSeconds: number,
  ): Promise<void> {
    let openAlert: AlertRow | null = null;
    try {
      openAlert = await getLatestOpenOfflineAlert(row.id);
    } catch (error) {
      console.warn("[pulseguard] Could not check open offline alerts:", errorText(error));
    }
    const offlineMs = offlineSeconds * 1000;
    // Seed the watchdog from the device timestamp so it fires immediately when
    // no offline alert is open, but never raises a duplicate after a restart.
    engineState = {
      ...engineState,
      lastTelemetryAt: deviceTs !== null ? deviceTs : nowMs - offlineMs - 1,
      offlineAlertActive: openAlert !== null,
    };
    publicAlertId = openAlert?.id ?? null;
    const offlineSnapshot = buildSnapshot(telemetry, nowMs, false);
    lastLiveSnapshot = offlineSnapshot;
    const ageText =
      deviceTs === null
        ? "missing device timestamp"
        : `device timestamp ${Math.max(0, Math.round((nowMs - deviceTs) / 1000))}s old`;
    console.log(
      `[pulseguard] Ignored cached RTDB snapshot (${ageText}; offline threshold ${offlineSeconds}s) — publishing offline state`,
    );
    await publishLive(row, offlineSnapshot, true);
  }

  async function handleTelemetry(raw: unknown, isInitialSnapshot = false): Promise<void> {
    const nowMs = Date.now();
    const telemetry = normalizeTelemetry(raw, nowMs);
    if (!telemetry) {
      console.warn("[pulseguard] Ignored malformed telemetry payload from /devices/" + deviceId + "/live");
      return;
    }

    const row = await refreshDevice();
    if (isInitialSnapshot) {
      const offlineSeconds = offlineSecondsFor(row);
      const deviceTs = deviceTimestampMs(raw);
      if (deviceTs === null || nowMs - deviceTs > offlineSeconds * 1000) {
        await handleStaleInitialSnapshot(telemetry, deviceTs, row, nowMs, offlineSeconds);
        return;
      }
    }
    const wasOffline = engineState.offlineAlertActive;

    const result = evaluateTelemetry(engineState, {
      telemetry,
      nowMs,
      thresholds: thresholdsFromRow(row),
      device: engineDeviceFromRow(row),
      makeId: () => `alt-${randomUUID()}`,
    });
    engineState = result.state;

    if (wasOffline) {
      console.log("[device] Telemetry resumed after an offline gap");
      try {
        const resolved = await resolveOpenOfflineAlerts(row);
        if (resolved > 0) await logDeviceEvent(row.id, "online", "ESP32 telemetry resumed over Wi-Fi");
        if (publicAlertId && row.publicEnabled) {
          await clearPublicAlertIfMatches(row.publicId, publicAlertId);
        }
      } catch (error) {
        console.warn("[pulseguard] Could not resolve offline alerts:", errorText(error));
      }
      publicAlertId = null;
    }

    sampleBuffer.push({
      recordedAt: new Date(nowMs),
      heartRate: telemetry.heartRate,
      spo2: telemetry.spo2,
      heartRateValid: telemetry.heartRateValid,
      spo2Valid: telemetry.spo2Valid,
      movementState: telemetry.movementState,
      accelMagnitude: telemetry.accelMagnitude,
      gyroMagnitude: telemetry.gyroMagnitude,
      buttonPressed: telemetry.buttonPressed,
    });
    scheduleFlush();

    if (telemetry.rawOnline && result.alerts.length > 0) {
      const publishedId = await raiseDrafts(row, result.alerts);
      if (publishedId) publicAlertId = publishedId;
    }

    const snapshot = buildSnapshot(telemetry, nowMs, telemetry.rawOnline);
    lastLiveSnapshot = snapshot;
    await publishLive(row, snapshot, result.alerts.length > 0);
  }

  /* --------------------------------- Watchdog -------------------------------- */

  async function watchdog(): Promise<void> {
    if (shuttingDown || engineState.lastTelemetryAt === null) return;
    const row = await refreshDevice();
    const nowMs = Date.now();
    const offlineSeconds = offlineSecondsFor(row);
    const { alert, state } = evaluateOffline(
      engineState,
      nowMs,
      offlineSeconds,
      engineDeviceFromRow(row),
      () => `alt-${randomUUID()}`,
    );
    if (!alert) return;

    engineState = state;
    console.warn(`[watchdog] No telemetry for ${offlineSeconds}s from ${row.id}`);
    const publishedId = await raiseDrafts(row, [alert]);
    if (publishedId) publicAlertId = publishedId;

    try {
      await logDeviceEvent(row.id, "offline", `No telemetry received for ${offlineSeconds} seconds`);
    } catch (error) {
      console.warn("[pulseguard] Could not log offline event:", errorText(error));
    }

    const offlineSnapshot: LiveSnapshot = {
      ...(lastLiveSnapshot ?? {
        heartRate: 0,
        spo2: 0,
        heartRateValid: false,
        spo2Valid: false,
        movementState: "steady",
        accelMagnitude: 0,
      }),
      online: false,
      updatedAt: nowMs,
    };
    lastLiveSnapshot = offlineSnapshot;
    await publishLive(row, offlineSnapshot, true);
  }

  /* ------------------------------ Serialised queue --------------------------- */

  let queue: Promise<void> = Promise.resolve();
  function enqueue(label: string, task: () => Promise<void>): void {
    queue = queue.then(task).catch((error) => {
      console.error(`[pulseguard] ${label} task failed:`, errorText(error));
    });
  }

  /* --------------------------------- Startup --------------------------------- */

  // Touch the admin app early so credential problems surface immediately.
  getAdminApp();

  // RTDB "value" fires once with the currently stored node on subscribe. If
  // that cached node is stale (device powered off while the worker was down),
  // treat it as offline state instead of a fresh sample.
  let initialSnapshotPending = true;
  const onValue = (snapshot: { val: () => unknown }) => {
    const isInitialSnapshot = initialSnapshotPending;
    initialSnapshotPending = false;
    const raw = snapshot.val();
    if (raw === null || raw === undefined) return;
    enqueue("telemetry", () => handleTelemetry(raw, isInitialSnapshot));
  };
  const onError = (error: Error) => {
    console.error("[pulseguard] RTDB listener error:", error.message);
  };
  liveRef.on("value", onValue, onError);

  const watchdogTimer = setInterval(() => {
    enqueue("watchdog", watchdog);
  }, WATCHDOG_INTERVAL_MS);

  // Periodic no-op refresh keeps device settings fresh even while telemetry is idle.
  const refreshTimer = setInterval(() => {
    enqueue("refresh", async () => {
      await refreshDevice(true);
    });
  }, 15_000);

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[pulseguard] ${signal} received — flushing and shutting down`);
    clearInterval(watchdogTimer);
    clearInterval(refreshTimer);
    liveRef.off("value", onValue);
    await queue.catch(() => undefined);
    await flushSamples();
    await closeDb().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  console.log("[pulseguard] Worker ready — waiting for telemetry");
}

main().catch((error) => {
  console.error("[pulseguard] Worker crashed:", error);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 100);
});
