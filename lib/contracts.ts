import { z } from "zod";
import type { AlertRecord, DeviceSettings, LiveSnapshot, MovementState } from "@/lib/types";

/* --------------------------------------------------------------------------
   Shared enums
   -------------------------------------------------------------------------- */

export const alertTypeSchema = z.enum(["fall", "abnormal_hr", "low_spo2", "button", "offline"]);
export const alertStatusSchema = z.enum(["active", "acknowledged", "resolved"]);
export const alertSeveritySchema = z.enum(["critical", "warning", "info"]);
export const movementStateSchema = z.enum(["steady", "motion", "impact"]);
export const rangeSchema = z.enum(["24h", "7d"]);

/* --------------------------------------------------------------------------
   Device telemetry — written by the ESP32 to /devices/{deviceId}/live
   -------------------------------------------------------------------------- */

export const telemetrySchema = z.object({
  heartRate: z.number().finite().min(0).max(300).optional(),
  hr: z.number().finite().min(0).max(300).optional(),
  spo2: z.number().finite().min(0).max(100).optional(),
  heartRateValid: z.boolean().optional(),
  hrValid: z.boolean().optional(),
  spo2Valid: z.boolean().optional(),
  accelMagnitude: z.number().finite().min(0).max(64).optional(),
  gyroMagnitude: z.number().finite().min(0).max(8000).optional(),
  movementState: movementStateSchema.optional(),
  movement: movementStateSchema.optional(),
  // Firmware may serialize flags as booleans or 0/1 numbers (ArduinoJson).
  impactDetected: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  impactG: z.number().finite().min(0).max(64).optional(),
  buttonPressed: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  buttonPressCount: z.number().int().min(0).optional(),
  seq: z.number().int().min(0).optional(),
  online: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  updatedAt: z.number().finite().optional(),
  updated_at: z.union([z.number().finite(), z.string()]).optional(),
  recordedAt: z.union([z.number().finite(), z.string()]).optional(),
});

export type RawTelemetry = z.infer<typeof telemetrySchema>;

export interface NormalizedTelemetry {
  heartRate: number;
  spo2: number;
  heartRateValid: boolean;
  spo2Valid: boolean;
  accelMagnitude: number;
  gyroMagnitude: number;
  movementState: MovementState;
  impactDetected: boolean;
  impactG: number | null;
  buttonPressed: boolean;
  buttonPressCount: number | null;
  seq: number | null;
  recordedAt: number;
  rawOnline: boolean;
}

function finiteOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseTimestamp(value: unknown, fallback: number): number {
  const numeric = finiteOrUndefined(value);
  if (numeric !== undefined) {
    // Accept seconds or milliseconds since epoch; anything below 10^11 is seconds.
    return numeric < 1e11 ? Math.round(numeric * 1000) : Math.round(numeric);
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/** Tolerant parser used by both the worker and client-side live mocks/tests. */
export function normalizeTelemetry(raw: unknown, nowMs: number = Date.now()): NormalizedTelemetry | null {
  const parsed = telemetrySchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;

  const heartRate = Math.round(data.heartRate ?? data.hr ?? 0);
  const spo2 = Math.round(data.spo2 ?? 0);
  const heartRateValid =
    data.heartRateValid ?? data.hrValid ?? (heartRate >= 30 && heartRate <= 220);
  const spo2Valid = data.spo2Valid ?? (spo2 >= 50 && spo2 <= 100);
  const accelMagnitude = Number((data.accelMagnitude ?? 0).toFixed(3));
  const gyroMagnitude = Number((data.gyroMagnitude ?? 0).toFixed(2));
  const explicitState = data.movementState ?? data.movement;
  const movementState: MovementState =
    explicitState ?? (accelMagnitude >= 2.2 ? "impact" : accelMagnitude > 0.25 ? "motion" : "steady");
  const impactDetected = data.impactDetected === true || data.impactDetected === 1;
  const impactG =
    impactDetected ? (data.impactG ?? accelMagnitude ?? null) : (data.impactG ?? null);
  const recordedAt = parseTimestamp(data.recordedAt ?? data.updatedAt ?? data.updated_at, nowMs);

  return {
    heartRate,
    spo2,
    heartRateValid,
    spo2Valid,
    accelMagnitude,
    gyroMagnitude,
    movementState,
    impactDetected,
    impactG,
    buttonPressed: data.buttonPressed === true || data.buttonPressed === 1,
    buttonPressCount: data.buttonPressCount ?? null,
    seq: data.seq ?? null,
    recordedAt,
    rawOnline: data.online !== false && data.online !== 0,
  };
}

/* --------------------------------------------------------------------------
   Sanitized public projections — /public/{publicId}/live and /alert
   -------------------------------------------------------------------------- */

export const publicLiveSchema = z.object({
  heartRate: z.number(),
  spo2: z.number(),
  heartRateValid: z.boolean(),
  spo2Valid: z.boolean(),
  movementState: movementStateSchema,
  accelMagnitude: z.number(),
  online: z.boolean(),
  updatedAt: z.number(),
});

export type PublicLiveProjection = z.infer<typeof publicLiveSchema> & Partial<LiveSnapshot>;

export const publicAlertSchema = z.object({
  id: z.string(),
  type: alertTypeSchema,
  status: alertStatusSchema,
  severity: alertSeveritySchema,
  triggeredAt: z.number(),
  acknowledgedAt: z.number().nullable().optional(),
  resolvedAt: z.number().nullable().optional(),
  heartRate: z.number(),
  spo2: z.number(),
  impactG: z.number().nullable().optional(),
  summary: z.string(),
  note: z.string(),
  deviceName: z.string(),
  patientName: z.string(),
  patientInitials: z.string(),
});

export function sanitizePublicLive(snapshot: LiveSnapshot): PublicLiveProjection {
  // Only derived scalars and validity flags leave the private device node.
  return {
    heartRate: Math.round(snapshot.heartRate),
    spo2: Math.round(snapshot.spo2),
    heartRateValid: snapshot.heartRateValid,
    spo2Valid: snapshot.spo2Valid,
    movementState: snapshot.movementState,
    accelMagnitude: Number(snapshot.accelMagnitude.toFixed(2)),
    online: snapshot.online,
    updatedAt: snapshot.updatedAt,
  };
}

export function sanitizePublicAlert(alert: AlertRecord): z.infer<typeof publicAlertSchema> {
  return {
    id: alert.id,
    type: alert.type,
    status: alert.status,
    severity: alert.severity,
    triggeredAt: alert.triggeredAt,
    acknowledgedAt: alert.acknowledgedAt ?? null,
    resolvedAt: alert.resolvedAt ?? null,
    heartRate: alert.heartRate,
    spo2: alert.spo2,
    impactG: alert.impactG ?? null,
    summary: alert.summary,
    note: alert.note,
    deviceName: alert.deviceName,
    patientName: alert.patientName,
    patientInitials: alert.patientInitials,
  };
}

/* --------------------------------------------------------------------------
   Device settings + API payloads
   -------------------------------------------------------------------------- */

export const thresholdsSchema = z
  .object({
    hrLow: z.number().int().min(30).max(100),
    hrHigh: z.number().int().min(80).max(220),
    spo2Low: z.number().int().min(70).max(100),
    fallImpactG: z.number().min(0.8).max(8),
    sustainedSeconds: z.number().int().min(1).max(60),
    cooldownSeconds: z.number().int().min(0).max(300),
  })
  .refine((value) => value.hrHigh >= value.hrLow + 10, {
    message: "High heart-rate limit must be at least 10 bpm above the low limit.",
    path: ["hrHigh"],
  });

export const devicePatchSchema = z
  .object({
    publicEnabled: z.boolean().optional(),
    thresholds: thresholdsSchema.optional(),
    name: z.string().trim().min(1).max(80).optional(),
    patientName: z.string().trim().min(1).max(80).optional(),
  })
  .refine(
    (value) =>
      value.publicEnabled !== undefined ||
      value.thresholds !== undefined ||
      value.name !== undefined ||
      value.patientName !== undefined,
    { message: "No changes supplied." },
  );

export type DevicePatch = z.infer<typeof devicePatchSchema>;

export const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(200),
});

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(800),
  keys: z.object({
    p256dh: z.string().min(10).max(300),
    auth: z.string().min(8).max(120),
  }),
  label: z.string().trim().max(80).optional(),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url().max(800),
});

export const testAlertSchema = z.object({
  type: alertTypeSchema.exclude(["offline"]).default("button"),
});

export function toDeviceSettings(row: {
  id: string;
  publicId: string;
  name: string;
  patientName: string;
  patientInitials: string;
  timezone: string;
  publicEnabled: boolean;
  hrLow: number;
  hrHigh: number;
  spo2Low: number;
  fallImpactG: number;
  sustainedSeconds: number;
  cooldownSeconds: number;
}): DeviceSettings {
  return {
    deviceId: row.id,
    publicId: row.publicId,
    name: row.name,
    patientName: row.patientName,
    patientInitials: row.patientInitials,
    timezone: row.timezone,
    publicEnabled: row.publicEnabled,
    thresholds: {
      hrLow: row.hrLow,
      hrHigh: row.hrHigh,
      spo2Low: row.spo2Low,
      fallImpactG: row.fallImpactG,
      sustainedSeconds: row.sustainedSeconds,
      cooldownSeconds: row.cooldownSeconds,
    },
  };
}
