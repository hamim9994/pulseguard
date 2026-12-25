import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { getDb, getPool } from "@/db/index";
import {
  adminUsers,
  alerts,
  deviceEvents,
  devices,
  pushSubscriptions,
  telemetrySamples,
  type AdminUserRow,
  type AlertRow,
  type DeviceRow,
  type PushSubscriptionRow,
} from "@/db/schema";
import type { DevicePatch } from "@/lib/contracts";
import { toDeviceSettings } from "@/lib/contracts";
import type { EngineAlertDraft } from "@/lib/alert-engine";
import { buildAlertActivity, buildAlertMix, DEFAULT_DEVICE } from "@/lib/fixtures";
import {
  getDeviceId,
  getOfflineAfterSeconds,
  getPublicId,
} from "@/lib/server/env";
import type {
  ActivityItem,
  AlertRecord,
  AlertSeverity,
  AlertStatus,
  AlertType,
  DeviceSettings,
  HeartRatePoint,
  OverviewData,
  RangeKey,
} from "@/lib/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/* --------------------------------------------------------------------------
   Device
   -------------------------------------------------------------------------- */

export function initialsFromName(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  if (parts.length === 0) return "PG";
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "PG";
}

function defaultThresholds() {
  return DEFAULT_DEVICE.thresholds;
}

/** Returns the configured device row, creating it with sensible defaults on first use. */
export async function ensureDeviceRow(): Promise<DeviceRow> {
  const db = getDb();
  const id = getDeviceId();
  const publicId = getPublicId();

  const existing = await db.select().from(devices).where(eq(devices.id, id)).limit(1);
  if (existing[0]) return existing[0];

  const byPublic = await db.select().from(devices).where(eq(devices.publicId, publicId)).limit(1);
  if (byPublic[0]) return byPublic[0];

  const thresholds = defaultThresholds();
  const patientName = process.env.PATIENT_NAME?.trim() || DEFAULT_DEVICE.patientName;
  await db
    .insert(devices)
    .values({
      id,
      publicId,
      name: process.env.DEVICE_NAME?.trim() || DEFAULT_DEVICE.name,
      patientName,
      patientInitials: initialsFromName(patientName),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      publicEnabled: true,
      hrLow: thresholds.hrLow,
      hrHigh: thresholds.hrHigh,
      spo2Low: thresholds.spo2Low,
      fallImpactG: thresholds.fallImpactG,
      sustainedSeconds: thresholds.sustainedSeconds,
      cooldownSeconds: thresholds.cooldownSeconds,
      offlineAfterSeconds: getOfflineAfterSeconds(60),
    })
    .onConflictDoNothing();

  const created = await db.select().from(devices).where(eq(devices.id, id)).limit(1);
  if (created[0]) return created[0];
  const fallback = await db.select().from(devices).where(eq(devices.publicId, publicId)).limit(1);
  if (fallback[0]) return fallback[0];
  throw new Error("Unable to initialize the device record.");
}

export async function getDeviceRowById(id: string): Promise<DeviceRow | null> {
  const db = getDb();
  const rows = await db.select().from(devices).where(eq(devices.id, id)).limit(1);
  return rows[0] ?? null;
}

export function deviceRowToSettings(row: DeviceRow): DeviceSettings {
  return toDeviceSettings(row);
}

export async function updateDeviceSettings(row: DeviceRow, patch: DevicePatch): Promise<DeviceRow> {
  const db = getDb();
  const updates: Partial<typeof devices.$inferInsert> = { updatedAt: new Date() };
  if (patch.publicEnabled !== undefined) updates.publicEnabled = patch.publicEnabled;
  if (patch.name !== undefined) updates.name = patch.name;
  if (patch.patientName !== undefined) {
    updates.patientName = patch.patientName;
    updates.patientInitials = initialsFromName(patch.patientName);
  }
  if (patch.thresholds) {
    updates.hrLow = patch.thresholds.hrLow;
    updates.hrHigh = patch.thresholds.hrHigh;
    updates.spo2Low = patch.thresholds.spo2Low;
    updates.fallImpactG = patch.thresholds.fallImpactG;
    updates.sustainedSeconds = patch.thresholds.sustainedSeconds;
    updates.cooldownSeconds = patch.thresholds.cooldownSeconds;
  }
  const updated = await db.update(devices).set(updates).where(eq(devices.id, row.id)).returning();
  if (!updated[0]) throw new Error("Device record not found while saving.");
  return updated[0];
}

/* --------------------------------------------------------------------------
   Device events
   -------------------------------------------------------------------------- */

export async function logDeviceEvent(deviceId: string, kind: string, detail: string, happenedAt = new Date()): Promise<void> {
  const db = getDb();
  await db.insert(deviceEvents).values({ deviceId, kind, detail, happenedAt });
}

/* --------------------------------------------------------------------------
   Telemetry
   -------------------------------------------------------------------------- */

export interface TelemetryInsert {
  recordedAt: Date;
  heartRate: number;
  spo2: number;
  heartRateValid: boolean;
  spo2Valid: boolean;
  movementState: string;
  accelMagnitude: number;
  gyroMagnitude: number;
  buttonPressed: boolean;
}

export async function insertTelemetrySamples(deviceId: string, samples: TelemetryInsert[]): Promise<void> {
  if (samples.length === 0) return;
  const db = getDb();
  await db.insert(telemetrySamples).values(samples.map((sample) => ({ ...sample, deviceId })));
}

/* --------------------------------------------------------------------------
   Alerts
   -------------------------------------------------------------------------- */

export function alertRowToRecord(
  row: AlertRow,
  device: Pick<DeviceRow, "name" | "patientName" | "patientInitials">,
): AlertRecord {
  return {
    id: row.id,
    type: row.type as AlertType,
    status: row.status as AlertStatus,
    severity: row.severity as AlertSeverity,
    triggeredAt: row.triggeredAt.getTime(),
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.getTime() : null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.getTime() : null,
    heartRate: row.heartRate,
    spo2: row.spo2,
    impactG: row.impactG ?? null,
    summary: row.summary,
    note: row.note,
    deviceName: device.name,
    patientName: device.patientName,
    patientInitials: device.patientInitials,
  };
}

export async function createAlertFromDraft(device: DeviceRow, draft: EngineAlertDraft): Promise<AlertRecord> {
  const db = getDb();
  const inserted = await db
    .insert(alerts)
    .values({
      id: draft.id,
      deviceId: device.id,
      type: draft.type,
      status: "active",
      severity: draft.severity,
      triggeredAt: new Date(draft.triggeredAt),
      heartRate: draft.heartRate,
      spo2: draft.spo2,
      impactG: draft.impactG,
      summary: draft.summary,
      note: draft.note,
      context: draft.context,
    })
    .returning();
  return alertRowToRecord(inserted[0], device);
}

export async function listAlertRecords(
  device: DeviceRow,
  options: { sinceMs?: number; limit?: number; status?: AlertStatus; type?: AlertType } = {},
): Promise<AlertRecord[]> {
  const db = getDb();
  const filters = [eq(alerts.deviceId, device.id)];
  if (options.sinceMs !== undefined) filters.push(gte(alerts.triggeredAt, new Date(options.sinceMs)));
  if (options.status) filters.push(eq(alerts.status, options.status));
  if (options.type) filters.push(eq(alerts.type, options.type));

  const rows = await db
    .select()
    .from(alerts)
    .where(and(...filters))
    .orderBy(desc(alerts.triggeredAt))
    .limit(options.limit ?? 500);
  return rows.map((row) => alertRowToRecord(row, device));
}

export async function getAlertRow(deviceId: string, alertId: string): Promise<AlertRow | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(alerts)
    .where(and(eq(alerts.deviceId, deviceId), eq(alerts.id, alertId)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Moves an alert to acknowledged or resolved. Idempotent; resolved alerts stay closed.
 * Returns null when the alert does not exist for this device.
 */
export async function setAlertStatus(
  device: DeviceRow,
  alertId: string,
  next: "acknowledged" | "resolved",
): Promise<AlertRecord | null> {
  const db = getDb();
  const existing = await getAlertRow(device.id, alertId);
  if (!existing) return null;

  const now = new Date();
  if (existing.status === "resolved") {
    return alertRowToRecord(existing, device);
  }
  if (next === "acknowledged" && existing.status === "acknowledged") {
    return alertRowToRecord(existing, device);
  }

  const updates: Partial<typeof alerts.$inferInsert> = {};
  if (next === "acknowledged") {
    updates.status = "acknowledged";
    updates.acknowledgedAt = now;
  } else {
    updates.status = "resolved";
    updates.resolvedAt = now;
    updates.acknowledgedAt = existing.acknowledgedAt ?? now;
  }

  const updated = await db
    .update(alerts)
    .set(updates)
    .where(and(eq(alerts.deviceId, device.id), eq(alerts.id, alertId)))
    .returning();
  return updated[0] ? alertRowToRecord(updated[0], device) : null;
}

/** Latest offline alert still open (active or acknowledged), used to reconcile worker restarts. */
export async function getLatestOpenOfflineAlert(deviceId: string): Promise<AlertRow | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(alerts)
    .where(and(eq(alerts.deviceId, deviceId), eq(alerts.type, "offline"), inArray(alerts.status, ["active", "acknowledged"])))
    .orderBy(desc(alerts.triggeredAt))
    .limit(1);
  return rows[0] ?? null;
}

/** Auto-resolves open offline alerts once telemetry resumes. */
export async function resolveOpenOfflineAlerts(device: DeviceRow): Promise<number> {
  const db = getDb();
  const rows = await db
    .select()
    .from(alerts)
    .where(and(eq(alerts.deviceId, device.id), eq(alerts.type, "offline"), eq(alerts.status, "active")));
  if (rows.length === 0) return 0;
  const now = new Date();
  await db
    .update(alerts)
    .set({ status: "resolved", resolvedAt: now, acknowledgedAt: now })
    .where(and(eq(alerts.deviceId, device.id), eq(alerts.type, "offline"), eq(alerts.status, "active")));
  return rows.length;
}

/* --------------------------------------------------------------------------
   Activity + overview
   -------------------------------------------------------------------------- */

function eventKindToActivity(kind: string): { tone: ActivityItem["tone"]; title: string } {
  switch (kind) {
    case "online":
      return { tone: "success", title: "Device online" };
    case "offline":
      return { tone: "warning", title: "Device offline" };
    case "settings":
      return { tone: "neutral", title: "Device settings updated" };
    case "test":
      return { tone: "warning", title: "Test alert raised" };
    default:
      return { tone: "neutral", title: "Device event" };
  }
}

async function listActivity(device: DeviceRow, alertsInRange: AlertRecord[], sinceMs: number): Promise<ActivityItem[]> {
  const db = getDb();
  const events = await db
    .select()
    .from(deviceEvents)
    .where(and(eq(deviceEvents.deviceId, device.id), gte(deviceEvents.happenedAt, new Date(sinceMs))))
    .orderBy(desc(deviceEvents.happenedAt))
    .limit(12);

  const alertItems = buildAlertActivity(alertsInRange);
  const eventItems: ActivityItem[] = events.map((event) => {
    const meta = eventKindToActivity(event.kind);
    return {
      id: `event-${event.id}`,
      tone: meta.tone,
      kind: "device",
      title: meta.title,
      detail: event.detail,
      time: event.happenedAt.getTime(),
    };
  });
  return [...alertItems, ...eventItems].sort((a, b) => b.time - a.time).slice(0, 8);
}

function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function buildBucketLabels(range: RangeKey, startMs: number): Array<{ label: string; fullLabel: string }> {
  if (range === "24h") {
    const bucketMs = 4 * HOUR_MS;
    const labels: Array<{ label: string; fullLabel: string }> = [];
    for (let index = 0; index < 6; index += 1) {
      const start = new Date(startMs + index * bucketMs);
      const end = new Date(startMs + (index + 1) * bucketMs);
      const hh = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
      const day = start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
      labels.push({
        label: `${hh(start)}–${hh(end)}`,
        fullLabel: `${day} · ${hh(start)}–${hh(end)}`,
      });
    }
    return labels;
  }
  const labels: Array<{ label: string; fullLabel: string }> = [];
  for (let index = 0; index < 7; index += 1) {
    const date = new Date(startMs + index * DAY_MS);
    labels.push({
      label: date.toLocaleDateString("en-GB", { weekday: "short" }),
      fullLabel: date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }),
    });
  }
  return labels;
}

interface HeartRateBucketRow {
  bucket: number;
  average: number;
  resting: number;
  samples: number;
}

async function buildLiveHeartRateSeries(
  deviceId: string,
  range: RangeKey,
  nowMs: number,
): Promise<{ points: HeartRatePoint[]; startMs: number; bucketMs: number }> {
  const bucketMs = range === "24h" ? 4 * HOUR_MS : DAY_MS;
  const bucketCount = range === "24h" ? 6 : 7;
  const startMs = range === "24h" ? nowMs - bucketCount * bucketMs : startOfLocalDay(nowMs - 6 * DAY_MS);

  const pool = getPool();
  const result = await pool.query<HeartRateBucketRow>(
    `SELECT LEAST($4::int - 1, GREATEST(0, floor(extract(epoch from (recorded_at - to_timestamp($2::double precision / 1000.0))) / $3::double precision)::int)) AS bucket,
            COALESCE(avg(heart_rate), 0)::float8 AS average,
            COALESCE(percentile_cont(0.15) WITHIN GROUP (ORDER BY heart_rate), 0)::float8 AS resting,
            count(*)::int AS samples
       FROM telemetry_samples
      WHERE device_id = $1
        AND recorded_at >= to_timestamp($2::double precision / 1000.0)
        AND heart_rate_valid = true
        AND heart_rate > 0
      GROUP BY 1
      ORDER BY 1`,
    [deviceId, startMs, bucketMs, bucketCount],
  );

  const byBucket = new Map<number, HeartRateBucketRow>();
  for (const row of result.rows) {
    byBucket.set(Number(row.bucket), {
      bucket: Number(row.bucket),
      average: Number(row.average),
      resting: Number(row.resting),
      samples: Number(row.samples),
    });
  }

  const labels = buildBucketLabels(range, startMs);
  const points: HeartRatePoint[] = labels.map((label, index) => {
    const row = byBucket.get(index);
    return {
      label: label.label,
      fullLabel: label.fullLabel,
      average: row ? Math.round(row.average) : 0,
      resting: row ? Math.round(row.resting) : 0,
      samples: row ? row.samples : 0,
    };
  });
  return { points, startMs, bucketMs };
}

async function buildLiveSparklines(deviceId: string, sinceMs: number): Promise<{ spo2Series: number[]; movementSeries: number[] }> {
  const pool = getPool();
  const result = await pool.query<{ spo2: number; spo2_valid: boolean; accel_magnitude: number }>(
    `SELECT spo2, spo2_valid, accel_magnitude
       FROM telemetry_samples
      WHERE device_id = $1 AND recorded_at >= to_timestamp($2::double precision / 1000.0)
      ORDER BY recorded_at DESC
      LIMIT 48`,
    [deviceId, sinceMs],
  );
  const rows = [...result.rows].reverse();
  const spo2Series = rows
    .filter((row) => row.spo2_valid && row.spo2 >= 50 && row.spo2 <= 100)
    .map((row) => Number(row.spo2))
    .slice(-12);
  const movementSeries = rows.map((row) => Number(Number(row.accel_magnitude).toFixed(2))).slice(-12);

  const zeroFill = (values: number[], fallbackValue: number): number[] =>
    values.length >= 3 ? values : [...Array.from({ length: 12 - values.length }, () => fallbackValue), ...values];

  return {
    spo2Series: zeroFill(spo2Series, spo2Series[0] ?? 0),
    movementSeries: zeroFill(movementSeries, 0),
  };
}

export async function getLiveOverview(device: DeviceRow, range: RangeKey, nowMs: number): Promise<OverviewData> {
  const windowMs = range === "24h" ? DAY_MS : 7 * DAY_MS;
  const alertSince = nowMs - 7 * DAY_MS;
  const allAlertsInWeek = await listAlertRecords(device, { sinceMs: alertSince, limit: 500 });
  const inRange = allAlertsInWeek.filter((alert) => alert.triggeredAt >= nowMs - windowMs);

  const alertsToday = allAlertsInWeek.filter((alert) => alert.triggeredAt >= nowMs - DAY_MS).length;
  const yesterday = allAlertsInWeek.filter(
    (alert) => alert.triggeredAt < nowMs - DAY_MS && alert.triggeredAt >= nowMs - 2 * DAY_MS,
  ).length;
  const activeNow = allAlertsInWeek.filter((alert) => alert.status === "active").length;

  const { points: heartRateSeries } = await buildLiveHeartRateSeries(device.id, range, nowMs);
  const { spo2Series, movementSeries } = await buildLiveSparklines(device.id, nowMs - DAY_MS);
  const activity = await listActivity(device, allAlertsInWeek, alertSince);
  const settings = deviceRowToSettings(device);

  return {
    range,
    heartRateSeries,
    alertMix: buildAlertMix(inRange),
    totalAlertsInRange: inRange.length,
    alertsToday,
    alertsTodayDelta: alertsToday - yesterday,
    activeNow,
    spo2Series,
    movementSeries,
    recentAlerts: allAlertsInWeek.slice(0, 5),
    allAlerts: allAlertsInWeek,
    activity,
    device: settings,
  };
}

/* --------------------------------------------------------------------------
   Push subscriptions
   -------------------------------------------------------------------------- */

export async function savePushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
  label?: string;
}): Promise<PushSubscriptionRow> {
  const db = getDb();
  const now = new Date();
  const rows = await db
    .insert(pushSubscriptions)
    .values({
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      label: input.label ?? null,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        p256dh: input.p256dh,
        auth: input.auth,
        label: input.label ?? null,
        lastSeenAt: now,
      },
    })
    .returning();
  return rows[0];
}

export async function listPushSubscriptions(): Promise<PushSubscriptionRow[]> {
  const db = getDb();
  return db.select().from(pushSubscriptions).orderBy(desc(pushSubscriptions.lastSeenAt));
}

export async function deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
  const db = getDb();
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}

export async function deletePushSubscriptionById(id: number): Promise<void> {
  const db = getDb();
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
}

/* --------------------------------------------------------------------------
   Admin users
   -------------------------------------------------------------------------- */

export async function findAdminByEmail(email: string): Promise<AdminUserRow | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.email, email.trim().toLowerCase()))
    .limit(1);
  return rows[0] ?? null;
}

export async function countAdminUsers(): Promise<number> {
  const db = getDb();
  const rows = await db.select().from(adminUsers).limit(50);
  return rows.length;
}

export async function createAdminUser(input: {
  email: string;
  name: string;
  role?: string;
  passwordHash: string;
}): Promise<AdminUserRow> {
  const db = getDb();
  const rows = await db
    .insert(adminUsers)
    .values({
      email: input.email.trim().toLowerCase(),
      name: input.name,
      role: input.role ?? "Primary caregiver",
      passwordHash: input.passwordHash,
    })
    .returning();
  return rows[0];
}
