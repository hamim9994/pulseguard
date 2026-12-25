"use client";

/**
 * Browser-side Web Push helpers. The service worker (`/public/sw.js`) shows
 * pushes sent by the worker, and this module registers it with the VAPID key.
 */

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

export function webPushConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim());
}

export function webPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined" &&
    webPushConfigured()
  );
}

export interface PushSyncResult {
  ok: boolean;
  reason?: string;
}

/**
 * Registers the service worker, creates (or reuses) a PushManager subscription
 * and stores it on the server. Safe to call repeatedly.
 */
export async function syncWebPushSubscription(): Promise<PushSyncResult> {
  if (!webPushSupported()) {
    return { ok: false, reason: "Web Push is not configured for this build." };
  }
  if (Notification.permission !== "granted") {
    return { ok: false, reason: "Notification permission has not been granted." };
  }

  try {
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;

    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!.trim()),
      }));

    const serialized = subscription.toJSON();
    const endpoint = serialized.endpoint ?? subscription.endpoint;
    const p256dh = serialized.keys?.p256dh;
    const auth = serialized.keys?.auth;
    if (!endpoint || !p256dh || !auth) {
      return { ok: false, reason: "The browser returned an incomplete push subscription." };
    }

    const response = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint, keys: { p256dh, auth }, label: navigator.platform || undefined }),
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      return { ok: false, reason: payload?.error ?? `Subscription request failed (${response.status}).` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "Web Push subscription failed." };
  }
}

/** Removes this browser's push subscription from the server and the browser. */
export async function removeWebPushSubscription(): Promise<{ removed: boolean }> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { removed: false };
  }
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return { removed: false };
    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
    return { removed: true };
  } catch {
    // Best effort only.
    return { removed: false };
  }
}
