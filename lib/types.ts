export type AlertType = "fall" | "abnormal_hr" | "low_spo2" | "button" | "offline";
export type AlertStatus = "active" | "acknowledged" | "resolved";
export type AlertSeverity = "critical" | "warning" | "info";
export type RangeKey = "24h" | "7d";
export type DataMode = "demo" | "live";

export interface AlertRecord {
  id: string;
  type: AlertType;
  status: AlertStatus;
  severity: AlertSeverity;
  triggeredAt: number;
  acknowledgedAt?: number | null;
  resolvedAt?: number | null;
  heartRate: number;
  spo2: number;
  impactG?: number | null;
  note: string;
  summary: string;
  deviceName: string;
  patientName: string;
  patientInitials: string;
}

export interface ActivityItem {
  id: string;
  tone: "success" | "warning" | "error" | "neutral";
  kind: "fall" | "heart" | "oxygen" | "button" | "ack" | "resolve" | "device";
  title: string;
  detail: string;
  time: number;
}

export interface HeartRatePoint {
  label: string;
  fullLabel: string;
  average: number;
  resting: number;
  samples: number;
}

export interface AlertSlice {
  type: AlertType;
  label: string;
  count: number;
  color: string;
}

export interface OverviewData {
  range: RangeKey;
  heartRateSeries: HeartRatePoint[];
  alertMix: AlertSlice[];
  totalAlertsInRange: number;
  alertsToday: number;
  alertsTodayDelta: number;
  activeNow: number;
  spo2Series: number[];
  movementSeries: number[];
  recentAlerts: AlertRecord[];
  allAlerts: AlertRecord[];
  activity: ActivityItem[];
  device: DeviceSettings;
}

export interface DeviceThresholds {
  hrLow: number;
  hrHigh: number;
  spo2Low: number;
  fallImpactG: number;
  sustainedSeconds: number;
  cooldownSeconds: number;
}

export interface DeviceSettings {
  deviceId: string;
  publicId: string;
  name: string;
  patientName: string;
  patientInitials: string;
  timezone: string;
  publicEnabled: boolean;
  thresholds: DeviceThresholds;
}

export type MovementState = "steady" | "motion" | "impact";

export interface LiveSnapshot {
  heartRate: number;
  spo2: number;
  heartRateValid: boolean;
  spo2Valid: boolean;
  movementState: MovementState;
  accelMagnitude: number;
  online: boolean;
  updatedAt: number;
}

export interface DashboardUser {
  name: string;
  role: string;
  initials: string;
}

export interface AppNotification {
  id: string;
  title: string;
  detail: string;
  time: number;
  tone: "error" | "warning" | "success" | "neutral";
  href?: string;
}
