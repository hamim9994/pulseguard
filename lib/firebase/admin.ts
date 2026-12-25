import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { getFirebaseDatabaseUrl, hasFirebaseAdminCredentials } from "@/lib/server/env";

/**
 * Firebase Admin helpers (server/worker only).
 * Credentials come from FIREBASE_SERVICE_ACCOUNT_JSON, FIREBASE_SERVICE_ACCOUNT_PATH,
 * GOOGLE_APPLICATION_CREDENTIALS or the RTDB emulator host.
 * The Admin SDK bypasses Realtime Database rules, so it can read /devices/* and write /public/*.
 */

function normalizeServiceAccount(parsed: Record<string, unknown>): ServiceAccount {
  if (typeof parsed.private_key === "string") {
    parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
  }
  return parsed as unknown as ServiceAccount;
}

function readServiceAccountJson(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  return normalizeServiceAccount(JSON.parse(raw) as Record<string, unknown>);
}

function readServiceAccountFile(path: string): ServiceAccount {
  return normalizeServiceAccount(JSON.parse(readFileSync(resolve(path), "utf8")) as Record<string, unknown>);
}

export function getAdminApp(): App {
  const existing = getApps();
  if (existing.length > 0) return existing[0] ?? getApp();

  const databaseURL = getFirebaseDatabaseUrl();
  const emulatorHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST?.trim();

  if (emulatorHost) {
    return initializeApp({
      databaseURL,
      projectId: process.env.FIREBASE_PROJECT_ID?.trim() || "heartrealtime",
    });
  }

  const json = readServiceAccountJson();
  if (json) {
    return initializeApp({ credential: cert(json), databaseURL });
  }

  const path = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
  if (path) {
    return initializeApp({ credential: cert(readServiceAccountFile(path)), databaseURL });
  }

  return initializeApp({ credential: applicationDefault(), databaseURL });
}

export function getAdminDatabase() {
  return getDatabase(getAdminApp());
}

export { hasFirebaseAdminCredentials };

/** Writes the sanitized live projection to /public/{publicId}/live. */
export async function publishPublicLive(publicId: string, snapshot: object): Promise<void> {
  await getAdminDatabase().ref(`public/${publicId}/live`).set(snapshot);
}

/** Publishes (or clears, with null) the active public alert at /public/{publicId}/alert. */
export async function publishPublicAlert(publicId: string, alert: object | null): Promise<void> {
  await getAdminDatabase().ref(`public/${publicId}/alert`).set(alert);
}

/** Removes an active public alert only if it matches the given alert id. */
export async function clearPublicAlertIfMatches(publicId: string, alertId: string): Promise<void> {
  const ref = getAdminDatabase().ref(`public/${publicId}/alert`);
  const snapshot = await ref.get();
  const current = snapshot.val() as { id?: string } | null;
  if (current && current.id === alertId) {
    await ref.set(null);
  }
}

export async function setPublicChannelEnabled(publicId: string, enabled: boolean): Promise<void> {
  await getAdminDatabase().ref(`public/${publicId}/enabled`).set(enabled);
}
