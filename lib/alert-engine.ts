import { randomUUID } from "node:crypto";
import type { NormalizedTelemetry } from "@/lib/contracts";
import type { AlertSeverity, AlertType, MovementState } from "@/lib/types";

/**
 * Pure alert engine shared by the telemetry worker and the engine checks.
 *
 * Heuristics (prototype, not a medical device):
 *  - fall:        impact event, or accelMagnitude >= fallImpactG combined with an
 *                 impact movement state or high gyro magnitude.
 *  - abnormal_hr: valid HR outside [hrLow, hrHigh] continuously for sustainedSeconds.
 *  - low_spo2:    valid SpO2 below spo2Low continuously for sustainedSeconds.
 *  - button:      rising edge of the physical pushbutton (or a new buttonPressCount).
 *  - offline:     no telemetry for longer than offlineAfterSeconds (watchdog).
 *
 * Every emergency type respects cooldownSeconds between repeated triggers.
 */

export interface EngineThresholds {
  hrLow: number;
  hrHigh: number;
  spo2Low: number;
  fallImpactG: number;
  sustainedSeconds: number;
  cooldownSeconds: number;
}

export interface EngineDevice {
  name: string;
  patientName: string;
  patientInitials: string;
}

export interface EngineAlertDraft {
  id: string;
  type: AlertType;
  severity: AlertSeverity;
  triggeredAt: number;
  heartRate: number;
  spo2: number;
  impactG: number | null;
  summary: string;
  note: string;
  context: Record<string, unknown>;
}

export interface EngineState {
  hrOutSince: number | null;
  spo2OutSince: number | null;
  lastButtonPressed: boolean;
  lastButtonCount: number | null;
  lastSeq: number | null;
  lastAlertAt: Partial<Record<AlertType, number>>;
  lastTelemetryAt: number | null;
  offlineAlertActive: boolean;
  lastMovement: MovementState;
}

export interface EngineInput {
  telemetry: NormalizedTelemetry;
  nowMs: number;
  thresholds: EngineThresholds;
  device: EngineDevice;
  makeId?: () => string;
}

export interface EngineResult {
  alerts: EngineAlertDraft[];
  state: EngineState;
  reconnected: boolean;
}

export interface OfflineResult {
  alert: EngineAlertDraft | null;
  state: EngineState;
}

export function createEngineState(): EngineState {
  return {
    hrOutSince: null,
    spo2OutSince: null,
    lastButtonPressed: false,
    lastButtonCount: null,
    lastSeq: null,
    lastAlertAt: {},
    lastTelemetryAt: null,
    offlineAlertActive: false,
    lastMovement: "steady",
  };
}

function cooldownElapsed(state: EngineState, type: AlertType, nowMs: number, cooldownSeconds: number): boolean {
  const last = state.lastAlertAt[type];
  if (last === undefined) return true;
  return nowMs - last >= Math.max(0, cooldownSeconds) * 1000;
}

function draft(
  type: AlertType,
  severity: AlertSeverity,
  nowMs: number,
  makeId: () => string,
  fields: Omit<EngineAlertDraft, "id" | "type" | "severity" | "triggeredAt">,
): EngineAlertDraft {
  return { id: makeId(), type, severity, triggeredAt: nowMs, ...fields };
}

export function evaluateTelemetry(previous: EngineState, input: EngineInput): EngineResult {
  const { telemetry, nowMs, thresholds, device } = input;
  const makeId = input.makeId ?? randomUUID;
  const alerts: EngineAlertDraft[] = [];

  // Duplicate sequence numbers mean a repeated snapshot, not a new sample.
  if (telemetry.seq !== null && previous.lastSeq !== null && telemetry.seq === previous.lastSeq) {
    return { alerts, state: previous, reconnected: false };
  }

  const reconnected = previous.offlineAlertActive;
  const state: EngineState = {
    ...previous,
    lastSeq: telemetry.seq ?? previous.lastSeq,
    lastTelemetryAt: nowMs,
    offlineAlertActive: false,
    lastMovement: telemetry.movementState,
    lastAlertAt: { ...previous.lastAlertAt },
  };

  const hr = telemetry.heartRate;
  const spo2 = telemetry.spo2;

  /* ---------------------------- Pushbutton SOS --------------------------- */
  let buttonEdge = false;
  if (telemetry.buttonPressCount !== null) {
    buttonEdge =
      telemetry.buttonPressCount > 0 &&
      (state.lastButtonCount === null || telemetry.buttonPressCount > state.lastButtonCount);
    state.lastButtonCount = Math.max(state.lastButtonCount ?? 0, telemetry.buttonPressCount);
  } else {
    buttonEdge = telemetry.buttonPressed && !previous.lastButtonPressed;
  }
  state.lastButtonPressed = telemetry.buttonPressed;

  if (buttonEdge && cooldownElapsed(state, "button", nowMs, thresholds.cooldownSeconds)) {
    alerts.push(
      draft("button", "warning", nowMs, makeId, {
        heartRate: hr,
        spo2,
        impactG: null,
        summary: "Pushbutton pressed",
        note: "The physical SOS pushbutton on the device was pressed.",
        context: { source: "pushbutton", heartRateValid: telemetry.heartRateValid, spo2Valid: telemetry.spo2Valid },
      }),
    );
    state.lastAlertAt.button = nowMs;
  }

  /* ------------------------------ Fall check ----------------------------- */
  const impactG = telemetry.impactG ?? telemetry.accelMagnitude;
  const fallPattern =
    telemetry.impactDetected ||
    (telemetry.accelMagnitude >= thresholds.fallImpactG &&
      (telemetry.movementState === "impact" || telemetry.gyroMagnitude >= 90));

  if (fallPattern && cooldownElapsed(state, "fall", nowMs, thresholds.cooldownSeconds)) {
    const hrCopy = telemetry.heartRateValid ? `${hr} bpm` : "no valid pulse";
    const spo2Copy = telemetry.spo2Valid ? `${spo2}%` : "no valid reading";
    alerts.push(
      draft("fall", "critical", nowMs, makeId, {
        heartRate: hr,
        spo2,
        impactG: Number(impactG.toFixed(2)),
        summary: `Impact ${impactG.toFixed(1)} g · fall pattern`,
        note: `Impact above the ${thresholds.fallImpactG.toFixed(1)} g limit with a fall motion pattern detected by the MPU6050. Heart rate at trigger: ${hrCopy}, SpO₂ ${spo2Copy}.`,
        context: {
          source: "mpu6050",
          accelMagnitude: telemetry.accelMagnitude,
          gyroMagnitude: telemetry.gyroMagnitude,
          movementState: telemetry.movementState,
        },
      }),
    );
    state.lastAlertAt.fall = nowMs;
  }

  /* --------------------------- Abnormal heart rate ----------------------- */
  const hrOut = telemetry.heartRateValid && (hr < thresholds.hrLow || hr > thresholds.hrHigh);
  if (!hrOut) {
    state.hrOutSince = null;
  } else {
    if (state.hrOutSince === null) state.hrOutSince = nowMs;
    const elapsedSeconds = Math.round((nowMs - state.hrOutSince) / 1000);
    if (
      elapsedSeconds >= thresholds.sustainedSeconds &&
      cooldownElapsed(state, "abnormal_hr", nowMs, thresholds.cooldownSeconds)
    ) {
      const above = hr > thresholds.hrHigh;
      const limit = above ? thresholds.hrHigh : thresholds.hrLow;
      const severity: AlertSeverity = hr >= 150 || hr <= 40 ? "critical" : "warning";
      const displaySeconds = Math.max(elapsedSeconds, thresholds.sustainedSeconds);
      alerts.push(
        draft("abnormal_hr", severity, nowMs, makeId, {
          heartRate: hr,
          spo2,
          impactG: null,
          summary: `HR ${hr} bpm for ${displaySeconds} seconds`,
          note: `Heart rate stayed ${above ? "above" : "below"} the ${limit} bpm limit for ${displaySeconds} seconds.`,
          context: { source: "max30100", above, limit, sustainedSeconds: displaySeconds, spo2Valid: telemetry.spo2Valid },
        }),
      );
      state.lastAlertAt.abnormal_hr = nowMs;
    }
  }

  /* ------------------------------ Low SpO2 ------------------------------- */
  const spo2Out = telemetry.spo2Valid && spo2 < thresholds.spo2Low;
  if (!spo2Out) {
    state.spo2OutSince = null;
  } else {
    if (state.spo2OutSince === null) state.spo2OutSince = nowMs;
    const elapsedSeconds = Math.round((nowMs - state.spo2OutSince) / 1000);
    if (
      elapsedSeconds >= thresholds.sustainedSeconds &&
      cooldownElapsed(state, "low_spo2", nowMs, thresholds.cooldownSeconds)
    ) {
      const severity: AlertSeverity = spo2 < 88 ? "critical" : "warning";
      const displaySeconds = Math.max(elapsedSeconds, thresholds.sustainedSeconds);
      alerts.push(
        draft("low_spo2", severity, nowMs, makeId, {
          heartRate: hr,
          spo2,
          impactG: null,
          summary: `SpO₂ ${spo2}% for ${displaySeconds} seconds`,
          note: `${device.patientName}'s oxygen saturation stayed below the ${thresholds.spo2Low}% limit for ${displaySeconds} seconds.`,
          context: { source: "max30100", limit: thresholds.spo2Low, sustainedSeconds: displaySeconds },
        }),
      );
      state.lastAlertAt.low_spo2 = nowMs;
    }
  }

  return { alerts, state, reconnected };
}

/** Watchdog: raises one offline alert per disconnect after offlineAfterSeconds. */
export function evaluateOffline(
  previous: EngineState,
  nowMs: number,
  offlineAfterSeconds: number,
  device: EngineDevice,
  makeId: () => string = randomUUID,
): OfflineResult {
  if (previous.lastTelemetryAt === null || previous.offlineAlertActive) {
    return { alert: null, state: previous };
  }
  if (nowMs - previous.lastTelemetryAt < offlineAfterSeconds * 1000) {
    return { alert: null, state: previous };
  }
  const alert = draft("offline", "info", nowMs, makeId, {
    heartRate: 0,
    spo2: 0,
    impactG: null,
    summary: "No telemetry received",
    note: `${device.name} has not sent telemetry for more than ${offlineAfterSeconds} seconds.`,
    context: { source: "watchdog", offlineAfterSeconds, lastTelemetryAt: previous.lastTelemetryAt },
  });
  return {
    alert,
    state: {
      ...previous,
      offlineAlertActive: true,
      lastAlertAt: { ...previous.lastAlertAt, offline: nowMs },
      // Reset sustained timers so stale excursions do not fire immediately on reconnect.
      hrOutSince: null,
      spo2OutSince: null,
    },
  };
}
