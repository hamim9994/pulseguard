import type {
  ActivityItem,
  AlertRecord,
  AlertSlice,
  AlertType,
  AppNotification,
  DashboardUser,
  DeviceSettings,
  HeartRatePoint,
  OverviewData,
  RangeKey,
} from "@/lib/types";

export const SERIES_COLORS = {
  graphite: "#292633",
  mauve: "#776C82",
  ochre: "#AD824F",
  sage: "#6D8C82",
  track: "#EAE6E5",
} as const;

export const ALERT_TYPE_META: Record<
  AlertType,
  { label: string; shortLabel: string; category: string; color: string }
> = {
  fall: {
    label: "Fall detected",
    shortLabel: "Fall",
    category: "Falls",
    color: SERIES_COLORS.graphite,
  },
  low_spo2: {
    label: "Low oxygen",
    shortLabel: "SpO₂",
    category: "Low SpO₂",
    color: SERIES_COLORS.mauve,
  },
  abnormal_hr: {
    label: "Abnormal heart rate",
    shortLabel: "Heart rate",
    category: "Abnormal HR",
    color: SERIES_COLORS.ochre,
  },
  button: {
    label: "SOS button pressed",
    shortLabel: "SOS button",
    category: "SOS button",
    color: SERIES_COLORS.sage,
  },
  offline: {
    label: "Device offline",
    shortLabel: "Offline",
    category: "Offline",
    color: SERIES_COLORS.graphite,
  },
};

/** Order is fixed so the donut and legend always agree. */
export const ALERT_MIX_ORDER: AlertType[] = ["fall", "low_spo2", "abnormal_hr", "button"];

export const DEMO_USER: DashboardUser = {
  name: "Hamim",
  role: "Primary caregiver",
  initials: "HM",
};

export const DEFAULT_DEVICE: DeviceSettings = {
  deviceId: "esp32-living-room",
  publicId: "hamim-home",
  name: "Living Room ESP32",
  patientName: "Hamim",
  patientInitials: "HM",
  timezone: "Local time",
  publicEnabled: true,
  thresholds: {
    hrLow: 50,
    hrHigh: 120,
    spo2Low: 92,
    fallImpactG: 2.2,
    sustainedSeconds: 10,
    cooldownSeconds: 15,
  },
};

interface AlertSeed {
  type: AlertType;
  minutesAgo: number;
  status: AlertRecord["status"];
  heartRate: number;
  spo2: number;
  impactG?: number;
  summary: string;
  note: string;
  ackAfterMin?: number;
  resolveAfterMin?: number;
}

const ALERT_SEEDS: AlertSeed[] = [
  {
    type: "fall",
    minutesAgo: 2,
    status: "active",
    heartRate: 118,
    spo2: 94,
    impactG: 2.9,
    summary: "Impact 2.9 g · HR spike",
    note: "Impact of 2.9 g followed by reduced movement and a sustained heart-rate spike.",
  },
  {
    type: "abnormal_hr",
    minutesAgo: 48,
    status: "acknowledged",
    heartRate: 124,
    spo2: 96,
    summary: "124 bpm for 12 seconds",
    note: "Heart rate stayed above the 120 bpm limit for 12 seconds.",
    ackAfterMin: 5,
  },
  {
    type: "low_spo2",
    minutesAgo: 190,
    status: "resolved",
    heartRate: 76,
    spo2: 89,
    summary: "SpO₂ 89% for 14 seconds",
    note: "Oxygen saturation stayed below the 92% limit for 14 seconds.",
    resolveAfterMin: 4,
  },
  {
    type: "button",
    minutesAgo: 430,
    status: "resolved",
    heartRate: 82,
    spo2: 97,
    summary: "Pushbutton pressed",
    note: "The physical pushbutton on the device was pressed.",
    resolveAfterMin: 1,
  },
  {
    type: "abnormal_hr",
    minutesAgo: 1560,
    status: "resolved",
    heartRate: 48,
    spo2: 97,
    summary: "48 bpm for 11 seconds",
    note: "Heart rate stayed below the 50 bpm limit for 11 seconds.",
    resolveAfterMin: 3,
  },
  {
    type: "button",
    minutesAgo: 1800,
    status: "resolved",
    heartRate: 80,
    spo2: 96,
    summary: "Pushbutton pressed",
    note: "The physical pushbutton on the device was pressed.",
    resolveAfterMin: 2,
  },
  {
    type: "low_spo2",
    minutesAgo: 2940,
    status: "resolved",
    heartRate: 74,
    spo2: 90,
    summary: "SpO₂ 90% for 11 seconds",
    note: "Oxygen saturation stayed below the 92% limit for 11 seconds.",
    resolveAfterMin: 5,
  },
  {
    type: "abnormal_hr",
    minutesAgo: 3180,
    status: "resolved",
    heartRate: 127,
    spo2: 95,
    summary: "127 bpm for 10 seconds",
    note: "Heart rate stayed above the 120 bpm limit for 10 seconds.",
    resolveAfterMin: 4,
  },
  {
    type: "fall",
    minutesAgo: 4380,
    status: "resolved",
    heartRate: 112,
    spo2: 93,
    impactG: 2.6,
    summary: "Impact 2.6 g · HR spike",
    note: "Impact of 2.6 g followed by reduced movement and a heart-rate spike.",
    ackAfterMin: 2,
    resolveAfterMin: 8,
  },
  {
    type: "abnormal_hr",
    minutesAgo: 5820,
    status: "acknowledged",
    heartRate: 129,
    spo2: 96,
    summary: "129 bpm for 14 seconds",
    note: "Heart rate stayed above the 120 bpm limit for 14 seconds.",
    ackAfterMin: 9,
  },
  {
    type: "button",
    minutesAgo: 6240,
    status: "resolved",
    heartRate: 85,
    spo2: 98,
    summary: "Pushbutton pressed",
    note: "The physical pushbutton on the device was pressed.",
    resolveAfterMin: 1,
  },
  {
    type: "abnormal_hr",
    minutesAgo: 7260,
    status: "resolved",
    heartRate: 125,
    spo2: 97,
    summary: "125 bpm for 11 seconds",
    note: "Heart rate stayed above the 120 bpm limit for 11 seconds.",
    resolveAfterMin: 4,
  },
  {
    type: "low_spo2",
    minutesAgo: 8700,
    status: "resolved",
    heartRate: 79,
    spo2: 90,
    summary: "SpO₂ 90% for 12 seconds",
    note: "Oxygen saturation stayed below the 92% limit for 12 seconds.",
    resolveAfterMin: 3,
  },
];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export function buildDemoAlerts(nowMs: number, device: DeviceSettings = DEFAULT_DEVICE): AlertRecord[] {
  return ALERT_SEEDS.map((seed, index): AlertRecord => {
    const triggeredAt = nowMs - seed.minutesAgo * MINUTE;
    return {
      id: `demo-alert-${String(index + 1).padStart(2, "0")}`,
      type: seed.type,
      status: seed.status,
      severity: seed.type === "fall" ? "critical" : seed.type === "button" ? "warning" : "warning",
      triggeredAt,
      acknowledgedAt: seed.ackAfterMin ? triggeredAt + seed.ackAfterMin * MINUTE : null,
      resolvedAt: seed.resolveAfterMin ? triggeredAt + seed.resolveAfterMin * MINUTE : null,
      heartRate: seed.heartRate,
      spo2: seed.spo2,
      impactG: seed.impactG ?? null,
      note: seed.note,
      summary: seed.summary,
      deviceName: device.name,
      patientName: device.patientName,
      patientInitials: device.patientInitials,
    };
  }).sort((a, b) => b.triggeredAt - a.triggeredAt);
}

function buildHeartRateSeries(nowMs: number, range: RangeKey): HeartRatePoint[] {
  if (range === "24h") {
    const labels = ["00–04", "04–08", "08–12", "12–16", "16–20", "20–24"];
    const averages = [66, 63, 73, 81, 78, 71];
    const resting = [58, 57, 60, 63, 61, 59];
    const samples = [212, 220, 236, 244, 248, 232];
    const start = new Date(nowMs);
    start.setHours(0, 0, 0, 0);
    const dateLabel = start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return labels.map((label, index) => ({
      label,
      fullLabel: `${dateLabel} · ${label}`,
      average: averages[index],
      resting: resting[index],
      samples: samples[index],
    }));
  }

  const averages = [74, 77, 73, 79, 76, 81, 78];
  const resting = [62, 63, 61, 64, 62, 65, 63];
  const samples = [1420, 1468, 1392, 1510, 1476, 1542, 1498];
  const points: HeartRatePoint[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(nowMs - offset * DAY);
    const index = 6 - offset;
    points.push({
      label: date.toLocaleDateString("en-GB", { weekday: "short" }),
      fullLabel: date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }),
      average: averages[index],
      resting: resting[index],
      samples: samples[index],
    });
  }
  return points;
}

export function buildAlertMix(alerts: AlertRecord[]): AlertSlice[] {
  return ALERT_MIX_ORDER.map((type) => ({
    type,
    label: ALERT_TYPE_META[type].category,
    color: ALERT_TYPE_META[type].color,
    count: alerts.filter((alert) => alert.type === type).length,
  }));
}

export function buildAlertActivity(alerts: AlertRecord[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const alert of alerts) {
    if (alert.status === "active") {
      items.push({
        id: `${alert.id}-trigger`,
        tone: alert.type === "fall" ? "error" : "warning",
        kind:
          alert.type === "fall"
            ? "fall"
            : alert.type === "abnormal_hr"
              ? "heart"
              : alert.type === "low_spo2"
                ? "oxygen"
                : alert.type === "button"
                  ? "button"
                  : "device",
        title: ALERT_TYPE_META[alert.type].label,
        detail: `${alert.heartRate} bpm · ${alert.spo2}% SpO₂`,
        time: alert.triggeredAt,
      });
    }
    if (alert.acknowledgedAt) {
      items.push({
        id: `${alert.id}-ack`,
        tone: "warning",
        kind: "ack",
        title: `${ALERT_TYPE_META[alert.type].shortLabel} alert acknowledged`,
        detail: `Acknowledged by ${alert.patientName === "Hamim" ? "Hamim" : "caregiver"}`,
        time: alert.acknowledgedAt,
      });
    }
    if (alert.resolvedAt) {
      items.push({
        id: `${alert.id}-resolve`,
        tone: "success",
        kind: "resolve",
        title: `${ALERT_TYPE_META[alert.type].shortLabel} alert resolved`,
        detail: "Vitals returned to the expected range",
        time: alert.resolvedAt,
      });
    }
  }
  items.sort((a, b) => b.time - a.time);
  return items;
}

export function buildActivity(nowMs: number, alerts: AlertRecord[], includeDeviceEvent = true): ActivityItem[] {
  const generated = buildAlertActivity(alerts);
  const leading: ActivityItem[] = includeDeviceEvent
    ? [
        {
          id: "device-online",
          tone: "success",
          kind: "device",
          title: "Device online",
          detail: "ESP32 reconnected over Wi-Fi",
          time: nowMs - 11 * MINUTE,
        },
      ]
    : [];
  return [...generated, ...leading].sort((a, b) => b.time - a.time).slice(0, 8);
}

export function buildOverviewData(
  nowMs: number,
  range: RangeKey,
  device: DeviceSettings = DEFAULT_DEVICE,
): OverviewData {
  const allAlerts = buildDemoAlerts(nowMs, device);
  const windowMs = range === "24h" ? DAY : 7 * DAY;
  const inRange = allAlerts.filter((alert) => alert.triggeredAt >= nowMs - windowMs);
  const alertsToday = allAlerts.filter((alert) => alert.triggeredAt >= nowMs - DAY).length;
  const yesterday = allAlerts.filter(
    (alert) => alert.triggeredAt < nowMs - DAY && alert.triggeredAt >= nowMs - 2 * DAY,
  ).length;

  return {
    range,
    heartRateSeries: buildHeartRateSeries(nowMs, range),
    alertMix: buildAlertMix(inRange),
    totalAlertsInRange: inRange.length,
    alertsToday,
    alertsTodayDelta: alertsToday - yesterday,
    activeNow: allAlerts.filter((alert) => alert.status === "active").length,
    spo2Series: [97, 98, 97, 96, 97, 98, 97, 97, 97, 98, 97, 97],
    movementSeries: [0.04, 0.05, 0.04, 0.06, 0.05, 0.04, 0.07, 0.05, 0.08],
    recentAlerts: inRange,
    allAlerts,
    activity: buildActivity(nowMs, allAlerts),
    device,
  };
}

export function buildDemoNotifications(nowMs: number): AppNotification[] {
  const alerts = buildDemoAlerts(nowMs);
  return alerts.slice(0, 5).map((alert) => ({
    id: `notification-${alert.id}`,
    title: ALERT_TYPE_META[alert.type].label,
    detail:
      alert.status === "active"
        ? "Active now · needs acknowledgement"
        : alert.status === "acknowledged"
          ? "Acknowledged by caregiver"
          : "Resolved",
    time: alert.triggeredAt,
    tone: alert.status === "active" ? "error" : alert.status === "acknowledged" ? "warning" : "success",
    href: `/dashboard/alerts?focus=${encodeURIComponent(alert.id)}`,
  }));
}

export function makeLiveAlert(
  type: AlertType,
  nowMs: number,
  device: DeviceSettings = DEFAULT_DEVICE,
  overrides: Partial<AlertRecord> = {},
): AlertRecord {
  const base: Record<AlertType, { hr: number; spo2: number; summary: string; note: string; impactG?: number }> = {
    fall: {
      hr: 118,
      spo2: 94,
      summary: "Impact 2.9 g · HR spike",
      note: "Impact followed by reduced movement and a sustained heart-rate spike.",
      impactG: 2.9,
    },
    abnormal_hr: {
      hr: 124,
      spo2: 96,
      summary: "124 bpm for 12 seconds",
      note: "Heart rate stayed above the 120 bpm limit for 12 seconds.",
    },
    low_spo2: {
      hr: 76,
      spo2: 89,
      summary: "SpO₂ 89% for 14 seconds",
      note: "Oxygen saturation stayed below the 92% limit for 14 seconds.",
    },
    button: {
      hr: 82,
      spo2: 97,
      summary: "Pushbutton pressed",
      note: "The physical pushbutton on the device was pressed.",
    },
    offline: {
      hr: 0,
      spo2: 0,
      summary: "No telemetry received",
      note: "The device has not sent telemetry for more than 60 seconds.",
    },
  };
  const detail = base[type];
  return {
    id: `demo-live-${type}-${nowMs}`,
    type,
    status: "active",
    severity: type === "fall" ? "critical" : "warning",
    triggeredAt: nowMs,
    acknowledgedAt: null,
    resolvedAt: null,
    heartRate: detail.hr,
    spo2: detail.spo2,
    impactG: detail.impactG ?? null,
    summary: detail.summary,
    note: detail.note,
    deviceName: device.name,
    patientName: device.patientName,
    patientInitials: device.patientInitials,
    ...overrides,
  };
}
