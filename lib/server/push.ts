import * as webpush from "web-push";
import { hasVapidConfig } from "@/lib/server/env";
import { deletePushSubscriptionById, listPushSubscriptions } from "@/lib/server/store";
import type { AlertRecord } from "@/lib/types";

let vapidConfigured = false;

function ensureVapid(): boolean {
  if (!hasVapidConfig()) return false;
  if (!vapidConfigured) {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT!.trim(),
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!.trim(),
      process.env.VAPID_PRIVATE_KEY!.trim(),
    );
    vapidConfigured = true;
  }
  return true;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  alertId?: string;
  tone?: "error" | "warning" | "success" | "neutral";
}

export interface PushResult {
  sent: number;
  failed: number;
  skipped: boolean;
  reason?: string;
}

export function buildAlertPushPayload(alert: AlertRecord): PushPayload {
  const title =
    alert.type === "fall"
      ? "Fall detected — PulseGuard"
      : alert.type === "low_spo2"
        ? "Low oxygen — PulseGuard"
        : alert.type === "abnormal_hr"
          ? "Abnormal heart rate — PulseGuard"
          : alert.type === "button"
            ? "SOS button pressed — PulseGuard"
            : "Device offline — PulseGuard";
  return {
    title,
    body: `${alert.patientName}: ${alert.summary}. ${alert.heartRate} bpm · ${alert.spo2}% SpO₂.`,
    url: `/dashboard/alerts?focus=${encodeURIComponent(alert.id)}`,
    tag: `pulseguard-alert-${alert.id}`,
    alertId: alert.id,
    tone: alert.type === "fall" ? "error" : "warning",
  };
}

/** Sends a Web Push notification to every subscribed caregiver browser. */
export async function sendPushToAll(payload: PushPayload): Promise<PushResult> {
  if (!ensureVapid()) {
    return { sent: 0, failed: 0, skipped: true, reason: "VAPID keys are not configured." };
  }
  const subscriptions = await listPushSubscriptions();
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, skipped: false };
  }

  let sent = 0;
  let failed = 0;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify(payload),
        { TTL: 120, urgency: "high" },
      );
      sent += 1;
    } catch (error) {
      failed += 1;
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        // Browser unsubscribed or the endpoint expired.
        await deletePushSubscriptionById(subscription.id).catch(() => undefined);
      } else {
        console.warn(
          `[pulseguard] Web Push failed (${statusCode ?? "network"}):`,
          error instanceof Error ? error.message : error,
        );
      }
    }
  }
  return { sent, failed, skipped: false };
}
