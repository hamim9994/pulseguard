"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DATA_MODE, DEFAULT_PUBLIC_ID } from "@/lib/data-mode";
import { buildDemoNotifications, DEFAULT_DEVICE, makeLiveAlert } from "@/lib/fixtures";
import { subscribeToPublicChannel } from "@/lib/firebase/client";
import { clamp } from "@/lib/format";
import { isAudioRunning, playChime, startSiren, stopSiren, unlockAudio } from "@/lib/sound";
import { removeWebPushSubscription, syncWebPushSubscription } from "@/lib/push-client";
import type {
  AlertRecord,
  AlertStatus,
  AlertType,
  AppNotification,
  DataMode,
  DeviceSettings,
  LiveSnapshot,
} from "@/lib/types";

export interface ToastItem {
  id: string;
  tone: "success" | "warning" | "error" | "neutral";
  title: string;
  detail?: string;
}

interface AlertContextValue {
  dataMode: DataMode;
  device: DeviceSettings;
  live: LiveSnapshot;
  nowMs: number;
  overlayAlert: AlertRecord | null;
  notifications: AppNotification[];
  activeNotificationCount: number;
  sirenActive: boolean;
  localSilenced: boolean;
  soundEnabled: boolean;
  soundReady: boolean;
  notificationsEnabled: boolean;
  notificationsMuted: boolean;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
  raiseAlert: (alert: AlertRecord) => void;
  simulateAlert: (type: AlertType) => void;
  acknowledgeAlert: (id: string) => Promise<void>;
  resolveAlert: (id: string) => Promise<void>;
  silenceLocal: () => void;
  dismissOverlay: () => void;
  resumeSiren: () => Promise<boolean>;
  enableSound: () => Promise<boolean>;
  disableSound: () => void;
  enableNotifications: () => Promise<boolean>;
  disableNotifications: () => Promise<void>;
  testSiren: () => Promise<void>;
  testNotification: () => Promise<void>;
}

const AlertContext = createContext<AlertContextValue | null>(null);

export const SOUND_STORAGE_KEY = "pulseguard.sound";
const EMPTY_LIVE_ALERT_EVENT = "pulseguard:alert-updated";

function emitDemoAlertUpdate(id: string, status: AlertStatus, at: number) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EMPTY_LIVE_ALERT_EVENT, { detail: { id, status, at } }));
}

export function useAlertCenter(): AlertContextValue {
  const ctx = useContext(AlertContext);
  if (!ctx) throw new Error("useAlertCenter must be used inside AlertProvider");
  return ctx;
}

interface AlertProviderProps {
  initialNowMs: number;
  device?: DeviceSettings;
  publicId?: string;
  children: ReactNode;
}

export function AlertProvider({ initialNowMs, device = DEFAULT_DEVICE, publicId, children }: AlertProviderProps) {
  const channelPublicId = publicId ?? process.env.NEXT_PUBLIC_DEVICE_PUBLIC_ID ?? DEFAULT_PUBLIC_ID;
  const [nowMs, setNowMs] = useState(initialNowMs);
  const [live, setLive] = useState<LiveSnapshot>({
    heartRate: 78,
    spo2: 97,
    heartRateValid: true,
    spo2Valid: true,
    movementState: "steady",
    accelMagnitude: 0.08,
    online: true,
    updatedAt: initialNowMs,
  });
  const [overlayAlert, setOverlayAlert] = useState<AlertRecord | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>(() => buildDemoNotifications(initialNowMs));
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const [sirenActive, setSirenActive] = useState(false);
  const [localSilenced, setLocalSilenced] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationsMuted, setNotificationsMuted] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(0);
  const overlayRef = useRef<AlertRecord | null>(null);
  overlayRef.current = overlayAlert;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const notifEnabledRef = useRef(notificationsEnabled);
  notifEnabledRef.current = notificationsEnabled;
  const notifMutedRef = useRef(notificationsMuted);
  notifMutedRef.current = notificationsMuted;

  useEffect(() => {
    setNowMs(Date.now());
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const storedSound = window.localStorage.getItem(SOUND_STORAGE_KEY) === "1";
    if (storedSound) setSoundEnabled(true);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      setNotificationsEnabled(true);
    }
    setSoundReady(isAudioRunning());
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, "id">) => {
      toastCounter.current += 1;
      const id = `toast-${Date.now()}-${toastCounter.current}`;
      setToasts((current) => [...current.slice(-2), { ...toast, id }]);
      window.setTimeout(() => {
        setToasts((current) => current.filter((item) => item.id !== id));
      }, 4600);
    },
    [],
  );

  const showBrowserNotification = useCallback((title: string, body: string, tag: string) => {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const notification = new Notification(title, {
        body,
        tag,
        requireInteraction: tag !== "pulseguard-test",
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch {
      // Some browsers only allow notifications through a service worker.
    }
  }, []);

  const raiseAlert = useCallback(
    (alert: AlertRecord) => {
      if (alert.status !== "active") return;
      const alreadyShowing = overlayRef.current?.id === alert.id;
      setOverlayAlert((current) => (current?.id === alert.id ? current : alert));
      setLocalSilenced(false);
      setNotifications((current) => {
        const notificationId = `notification-${alert.id}`;
        if (current.some((item) => item.id === notificationId)) return current;
        const metaTitle = alert.summary;
        const tone = alert.type === "fall" ? ("error" as const) : ("warning" as const);
        return [
          {
            id: notificationId,
            title: `${alert.patientName}: ${metaTitle}`,
            detail: `${alert.heartRate} bpm · ${alert.spo2}% SpO₂ · needs acknowledgement`,
            time: alert.triggeredAt,
            tone,
            href: `/dashboard/alerts?focus=${encodeURIComponent(alert.id)}`,
          },
          ...current,
        ].slice(0, 12);
      });
      if (!alreadyShowing) {
        if (soundEnabledRef.current) {
          const started = startSiren();
          setSirenActive(started);
          if (started) setSoundReady(true);
        }
        if (notifEnabledRef.current && !notifMutedRef.current) {
          showBrowserNotification(
            alert.type === "fall" ? "Fall detected" : "PulseGuard emergency alert",
            `${alert.patientName}: ${alert.summary}. Open PulseGuard now.`,
            `pulseguard-alert-${alert.id}`,
          );
        }
      }
    },
    [showBrowserNotification],
  );

  const simulateAlert = useCallback(
    (type: AlertType) => {
      const alert = makeLiveAlert(type, Date.now(), device);
      if (DATA_MODE === "demo" && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("pulseguard:alert-raised", { detail: { alert } }));
      }
      raiseAlert(alert);
    },
    [device, raiseAlert],
  );

  const raiseAlertRef = useRef(raiseAlert);
  raiseAlertRef.current = raiseAlert;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;

  // Live channel: Firebase public projection when configured, otherwise demo telemetry.
  useEffect(() => {
    if (DATA_MODE !== "live") return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    subscribeToPublicChannel(channelPublicId, {
      onLive: (snapshot) => {
        setLive((prev) => ({ ...prev, ...snapshot, updatedAt: snapshot.updatedAt ?? Date.now() }));
      },
      onAlert: (alert) => {
        if (alert) raiseAlertRef.current(alert);
      },
      onStatus: (status) => {
        if (!status.connected) {
          setLive((prev) => ({ ...prev, online: false }));
        }
      },
    })
      .then((fn) => {
        if (cancelled) fn();
        else unsubscribe = fn;
      })
      .catch((error: unknown) => {
        pushToastRef.current({
          tone: "error",
          title: "Live channel unavailable",
          detail: error instanceof Error ? error.message : "Check the Firebase web configuration.",
        });
        setLive((prev) => ({ ...prev, online: false }));
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [channelPublicId]);

  useEffect(() => {
    if (DATA_MODE !== "demo") return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setLive((prev) => {
        if (!prev.online) return prev;
        const hrStep = Math.round((Math.random() - 0.5) * 4);
        const nextHr = clamp(prev.heartRate + hrStep, 74, 82);
        const nextSpo2 = nextHr > 80 ? 97 : 98;
        return {
          ...prev,
          heartRate: nextHr,
          spo2: nextSpo2,
          accelMagnitude: Number((0.06 + Math.random() * 0.03).toFixed(2)),
          updatedAt: Date.now(),
        };
      });
    }, 2800);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => stopSiren();
  }, []);

  const resumeSiren = useCallback(async (): Promise<boolean> => {
    const ready = await unlockAudio();
    if (!ready) {
      pushToast({
        tone: "error",
        title: "Audio is blocked",
        detail: "Allow sound for this site, then tap again to play the siren.",
      });
      return false;
    }
    setSoundReady(true);
    setSoundEnabled(true);
    window.localStorage.setItem(SOUND_STORAGE_KEY, "1");
    const started = startSiren();
    setSirenActive(started);
    if (started) setLocalSilenced(false);
    return started;
  }, [pushToast]);

  const silenceLocal = useCallback(() => {
    stopSiren();
    setSirenActive(false);
    setLocalSilenced(true);
  }, []);

  const dismissOverlay = useCallback(() => {
    stopSiren();
    setSirenActive(false);
    setOverlayAlert(null);
  }, []);

  const enableSound = useCallback(async (): Promise<boolean> => {
    const ready = await unlockAudio();
    if (!ready) {
      pushToast({
        tone: "error",
        title: "Audio unavailable",
        detail: "This browser could not start audio. Check site sound permissions and try again.",
      });
      return false;
    }
    window.localStorage.setItem(SOUND_STORAGE_KEY, "1");
    setSoundEnabled(true);
    setSoundReady(true);
    playChime();
    pushToast({
      tone: "success",
      title: "Emergency sound on",
      detail: "The siren will play on this device when an alert is triggered.",
    });
    return true;
  }, [pushToast]);

  const disableSound = useCallback(() => {
    stopSiren();
    setSirenActive(false);
    setSoundEnabled(false);
    setSoundReady(false);
    window.localStorage.removeItem(SOUND_STORAGE_KEY);
    pushToast({ tone: "neutral", title: "Emergency sound off", detail: "Alerts will stay visual on this device." });
  }, [pushToast]);

  const enableNotifications = useCallback(async (): Promise<boolean> => {
    if (typeof Notification === "undefined") {
      pushToast({
        tone: "error",
        title: "Notifications are not supported",
        detail: "This browser does not expose the Notification API.",
      });
      return false;
    }
    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      pushToast({
        tone: "error",
        title: "Notifications blocked",
        detail: "Allow notifications in your browser site settings to turn them on.",
      });
      return false;
    }
    setNotificationsEnabled(true);
    setNotificationsMuted(false);
    let detail = "PulseGuard can now notify this browser about new emergency alerts.";
    if (DATA_MODE === "live") {
      try {
        const result = await syncWebPushSubscription();
        if (result.ok) {
          detail = "Web Push is active for this browser, even when the dashboard is closed.";
        } else if (result.reason) {
          detail = `In-tab notifications are on. Background Web Push is not active: ${result.reason}`;
        }
      } catch {
        // Tab notifications still work when a service worker is unavailable.
      }
    }
    pushToast({
      tone: "success",
      title: "Browser notifications on",
      detail,
    });
    return true;
  }, [pushToast]);

  const disableNotifications = useCallback(async () => {
    setNotificationsMuted(true);
    let detail = "In-tab notifications are paused on this device. Revoke the browser permission from site settings to block them completely.";
    if (DATA_MODE === "live") {
      try {
        const result = await removeWebPushSubscription();
        if (result.removed) detail = "In-tab and background Web Push notifications are paused on this device.";
      } catch {
        // Muting in-tab notifications still works when push cleanup fails.
      }
    }
    pushToast({ tone: "neutral", title: "Notifications paused", detail });
  }, [pushToast]);

  const acknowledgeAlert = useCallback(
    async (id: string) => {
      stopSiren();
      setSirenActive(false);
      if (DATA_MODE === "live") {
        try {
          const response = await fetch(`/api/alerts/${encodeURIComponent(id)}/acknowledge`, { method: "POST" });
          if (!response.ok) throw new Error(`Request failed (${response.status})`);
        } catch (error) {
          pushToast({
            tone: "error",
            title: "Could not acknowledge alert",
            detail: error instanceof Error ? error.message : "Check your connection and try again.",
          });
          return;
        }
      } else {
        const at = Date.now();
        emitDemoAlertUpdate(id, "acknowledged", at);
        setNotifications((current) =>
          current.map((item) =>
            item.id === `notification-${id}`
              ? { ...item, detail: "Acknowledged by caregiver", tone: "warning" as const }
              : item,
          ),
        );
      }
      setOverlayAlert(null);
      pushToast({
        tone: "success",
        title: "Alert acknowledged",
        detail: "The siren is silent. The alert stays open until it is resolved.",
      });
    },
    [pushToast],
  );

  const resolveAlert = useCallback(
    async (id: string) => {
      stopSiren();
      setSirenActive(false);
      if (DATA_MODE === "live") {
        try {
          const response = await fetch(`/api/alerts/${encodeURIComponent(id)}/resolve`, { method: "POST" });
          if (!response.ok) throw new Error(`Request failed (${response.status})`);
        } catch (error) {
          pushToast({
            tone: "error",
            title: "Could not resolve alert",
            detail: error instanceof Error ? error.message : "Check your connection and try again.",
          });
          return;
        }
      } else {
        emitDemoAlertUpdate(id, "resolved", Date.now());
      }
      setOverlayAlert(null);
      pushToast({ tone: "success", title: "Alert resolved", detail: "The alert has been closed." });
    },
    [pushToast],
  );

  const testSiren = useCallback(async () => {
    const ready = isAudioRunning() || (await unlockAudio());
    if (!ready) {
      pushToast({
        tone: "error",
        title: "Audio unavailable",
        detail: "Check your browser's sound permissions and try again.",
      });
      return;
    }
    setSoundReady(true);
    window.localStorage.setItem(SOUND_STORAGE_KEY, "1");
    setSoundEnabled(true);
    const started = startSiren();
    setSirenActive(started);
    pushToast({ tone: "neutral", title: "Test siren playing", detail: "A short two-tone siren for 2.5 seconds." });
    window.setTimeout(() => {
      stopSiren();
      setSirenActive(false);
    }, 2500);
  }, [pushToast]);

  const testNotification = useCallback(async () => {
    let ok = notificationsEnabled;
    if (!ok) ok = await enableNotifications();
    if (!ok) return;
    showBrowserNotification(
      "PulseGuard test notification",
      "Emergency alerts will appear like this on your device.",
      "pulseguard-test",
    );
    pushToast({ tone: "success", title: "Test notification sent", detail: "Check your system notification area." });
  }, [enableNotifications, notificationsEnabled, pushToast, showBrowserNotification]);

  const activeNotificationCount = useMemo(() => notifications.filter((n) => n.tone === "error").length, [notifications]);

  const value = useMemo<AlertContextValue>(
    () => ({
      dataMode: DATA_MODE,
      device,
      live,
      nowMs,
      overlayAlert,
      notifications,
      activeNotificationCount,
      sirenActive,
      localSilenced,
      soundEnabled,
      soundReady,
      notificationsEnabled,
      notificationsMuted,
      toasts,
      pushToast,
      dismissToast,
      raiseAlert,
      simulateAlert,
      acknowledgeAlert,
      resolveAlert,
      silenceLocal,
      dismissOverlay,
      resumeSiren,
      enableSound,
      disableSound,
      enableNotifications,
      disableNotifications,
      testSiren,
      testNotification,
    }),
    [
      device,
      live,
      nowMs,
      overlayAlert,
      notifications,
      activeNotificationCount,
      sirenActive,
      localSilenced,
      soundEnabled,
      soundReady,
      notificationsEnabled,
      notificationsMuted,
      toasts,
      pushToast,
      dismissToast,
      raiseAlert,
      simulateAlert,
      acknowledgeAlert,
      resolveAlert,
      silenceLocal,
      dismissOverlay,
      resumeSiren,
      enableSound,
      disableSound,
      enableNotifications,
      disableNotifications,
      testSiren,
      testNotification,
    ],
  );

  return <AlertContext.Provider value={value}>{children}</AlertContext.Provider>;
}
