"use client";

import type { Database } from "firebase/database";
import type { AlertRecord, AlertType, LiveSnapshot, MovementState } from "@/lib/types";
import { DEFAULT_DEVICE, makeLiveAlert } from "@/lib/fixtures";

export interface PublicChannelHandlers {
  onLive: (snapshot: Partial<LiveSnapshot>) => void;
  onAlert?: (alert: AlertRecord | null) => void;
  onStatus?: (status: { connected: boolean; message?: string }) => void;
}

interface FirebaseWebConfig {
  apiKey: string;
  authDomain?: string;
  databaseURL: string;
  projectId?: string;
  appId?: string;
}

function readConfig(): FirebaseWebConfig | null {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const databaseURL =
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL || "https://heartrealtime-default-rtdb.firebaseio.com/";
  if (!apiKey) return null;
  return {
    apiKey,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    databaseURL,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };
}

export function hasFirebaseWebConfig(): boolean {
  return readConfig() !== null;
}

let dbPromise: Promise<Database> | null = null;

async function getDb(): Promise<Database> {
  if (dbPromise) return dbPromise;
  dbPromise = (async () => {
    const config = readConfig();
    if (!config) throw new Error("Firebase web configuration is missing.");
    const [{ getApps, getApp, initializeApp }, { getDatabase }] = await Promise.all([
      import("firebase/app"),
      import("firebase/database"),
    ]);
    const app = getApps().length > 0 ? getApp() : initializeApp(config);
    return getDatabase(app);
  })();
  return dbPromise;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asMovement(value: unknown): MovementState | undefined {
  return value === "steady" || value === "motion" || value === "impact" ? value : undefined;
}

function mapLive(raw: unknown): Partial<LiveSnapshot> {
  if (!raw || typeof raw !== "object") return {};
  const data = raw as Record<string, unknown>;
  const heartRate = asNumber(data.heartRate) ?? asNumber(data.hr);
  const spo2 = asNumber(data.spo2);
  const updatedAt =
    asNumber(data.updatedAt) ?? asNumber(data.updated_at) ?? (typeof data.updatedAt === "string" ? Date.parse(data.updatedAt) : undefined);
  return {
    heartRate,
    spo2,
    heartRateValid: data.heartRateValid === true || data.hrValid === true,
    spo2Valid: data.spo2Valid === true,
    movementState: asMovement(data.movementState) ?? asMovement(data.movement),
    accelMagnitude: asNumber(data.accelMagnitude),
    online: data.online !== false,
    updatedAt: Number.isFinite(updatedAt) ? (updatedAt as number) : Date.now(),
  };
}

const KNOWN_TYPES: AlertType[] = ["fall", "abnormal_hr", "low_spo2", "button", "offline"];

function mapAlert(raw: unknown): AlertRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const type = KNOWN_TYPES.includes(data.type as AlertType) ? (data.type as AlertType) : null;
  const triggeredAt = asNumber(data.triggeredAt) ?? (typeof data.triggeredAt === "string" ? Date.parse(data.triggeredAt) : NaN);
  if (!type || !Number.isFinite(triggeredAt)) return null;
  const fallback = makeLiveAlert(type, triggeredAt, DEFAULT_DEVICE);
  return {
    ...fallback,
    id: typeof data.id === "string" ? data.id : fallback.id,
    status: data.status === "acknowledged" || data.status === "resolved" ? data.status : "active",
    severity: data.severity === "critical" || data.severity === "info" ? data.severity : fallback.severity,
    heartRate: asNumber(data.heartRate) ?? fallback.heartRate,
    spo2: asNumber(data.spo2) ?? fallback.spo2,
    impactG: asNumber(data.impactG) ?? fallback.impactG ?? null,
    summary: typeof data.summary === "string" ? data.summary : fallback.summary,
    note: typeof data.note === "string" ? data.note : fallback.note,
    deviceName: typeof data.deviceName === "string" ? data.deviceName : fallback.deviceName,
    patientName: typeof data.patientName === "string" ? data.patientName : fallback.patientName,
    patientInitials: typeof data.patientInitials === "string" ? data.patientInitials : fallback.patientInitials,
  };
}

/**
 * Subscribes the browser to the sanitized public RTDB projection written by the worker:
 *   /public/{publicId}/live
 *   /public/{publicId}/alert
 */
export async function subscribeToPublicChannel(
  publicId: string,
  handlers: PublicChannelHandlers,
): Promise<() => void> {
  const db = await getDb();
  const { ref, onValue, off } = await import("firebase/database");
  const liveRef = ref(db, `public/${publicId}/live`);
  const alertRef = ref(db, `public/${publicId}/alert`);
  let lastAlertId: string | null = null;

  const liveListener = onValue(
    liveRef,
    (snapshot) => {
      handlers.onStatus?.({ connected: true });
      const mapped = mapLive(snapshot.val());
      if (Object.keys(mapped).length > 0) handlers.onLive(mapped);
    },
    (error) => handlers.onStatus?.({ connected: false, message: error.message }),
  );

  const alertListener = onValue(
    alertRef,
    (snapshot) => {
      const alert = mapAlert(snapshot.val());
      if (alert && alert.status === "active") {
        if (alert.id !== lastAlertId) {
          lastAlertId = alert.id;
          handlers.onAlert?.(alert);
        }
      } else if (!alert) {
        lastAlertId = null;
        handlers.onAlert?.(null);
      }
    },
    (error) => handlers.onStatus?.({ connected: false, message: error.message }),
  );

  return () => {
    off(liveRef, "value", liveListener);
    off(alertRef, "value", alertListener);
  };
}
