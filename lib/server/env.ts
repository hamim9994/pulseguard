/** Server-side environment helpers shared by API routes, scripts and the worker. */

export const DEFAULT_FIREBASE_DATABASE_URL = "https://heartrealtime-default-rtdb.firebaseio.com/";
export const DEFAULT_DEVICE_ID = "esp32-living-room";
export const DEFAULT_PUBLIC_ID = "hamim-home";

export function isLiveMode(): boolean {
  return process.env.NEXT_PUBLIC_DATA_MODE === "live";
}

export function getDeviceId(): string {
  return process.env.DEVICE_ID?.trim() || DEFAULT_DEVICE_ID;
}

export function getPublicId(): string {
  return process.env.DEVICE_PUBLIC_ID?.trim() || process.env.NEXT_PUBLIC_DEVICE_PUBLIC_ID?.trim() || DEFAULT_PUBLIC_ID;
}

export function getFirebaseDatabaseUrl(): string {
  const explicit = process.env.FIREBASE_DATABASE_URL?.trim() || process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim();
  if (explicit) return explicit;
  const emulatorHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST?.trim();
  if (emulatorHost) {
    const namespace = process.env.FIREBASE_PROJECT_ID?.trim() || "heartrealtime";
    return `http://${emulatorHost}/?ns=${namespace}`;
  }
  return DEFAULT_FIREBASE_DATABASE_URL;
}

export function hasFirebaseAdminCredentials(): boolean {
  if (process.env.FIREBASE_DATABASE_EMULATOR_HOST?.trim()) return true;
  return Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
      process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim(),
  );
}

export function hasVapidConfig(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() &&
      process.env.VAPID_PRIVATE_KEY?.trim() &&
      process.env.VAPID_SUBJECT?.trim(),
  );
}

export function getOfflineAfterSeconds(fallback = 60): number {
  const parsed = Number(process.env.OFFLINE_AFTER_SECONDS);
  return Number.isFinite(parsed) && parsed >= 5 ? Math.round(parsed) : fallback;
}

export function getTelemetryBatchMs(fallback = 2000): number {
  const parsed = Number(process.env.TELEMETRY_BATCH_MS);
  return Number.isFinite(parsed) && parsed >= 250 ? Math.round(parsed) : fallback;
}
