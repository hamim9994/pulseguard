/* PulseGuard service worker — Web Push delivery for caregiver browsers. */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "PulseGuard alert",
    body: "A new monitoring alert needs attention.",
    url: "/dashboard/alerts",
    tag: "pulseguard-alert",
    tone: "warning",
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text();
    }
  }

  const isCritical = payload.tone === "error";
  const options = {
    body: payload.body,
    tag: payload.tag,
    renotify: true,
    requireInteraction: isCritical,
    vibrate: isCritical ? [300, 120, 300, 120, 600] : [200, 100, 200],
    data: { url: payload.url || "/dashboard/alerts", alertId: payload.alertId || null },
    icon: "/icon.svg",
    badge: "/icon.svg",
    timestamp: Date.now(),
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = (event.notification.data && event.notification.data.url) || "/dashboard/alerts";
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin)) {
          try {
            await client.focus();
            if ("navigate" in client) await client.navigate(targetUrl);
            return;
          } catch {
            // Try the next client.
          }
        }
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  // Browsers rotate endpoints occasionally; ask any open tab to re-subscribe.
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({ type: "pulseguard:push-resubscribe" });
      }
    })(),
  );
});
