import {
  createEngineState,
  evaluateOffline,
  evaluateTelemetry,
  type EngineInput,
  type EngineState,
} from "@/lib/alert-engine";
import { normalizeTelemetry, sanitizePublicLive, type NormalizedTelemetry } from "@/lib/contracts";
import type { AlertType } from "@/lib/types";

/**
 * Credential-free checks for the pure alert engine + telemetry normalizer.
 * Usage: npm run test:engine
 */

const THRESHOLDS = {
  hrLow: 50,
  hrHigh: 120,
  spo2Low: 92,
  fallImpactG: 2.2,
  sustainedSeconds: 10,
  cooldownSeconds: 15,
};
const DEVICE = { name: "Test ESP32", patientName: "Hamim", patientInitials: "HM" };

let failures = 0;
let checks = 0;

function check(name: string, condition: boolean, detail?: string): void {
  checks += 1;
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

let idCounter = 0;
const makeId = () => `test-alert-${(idCounter += 1)}`;

function baseTelemetry(overrides: Partial<NormalizedTelemetry> = {}): NormalizedTelemetry {
  return {
    heartRate: 78,
    spo2: 97,
    heartRateValid: true,
    spo2Valid: true,
    accelMagnitude: 0.08,
    gyroMagnitude: 1.5,
    movementState: "steady",
    impactDetected: false,
    impactG: null,
    buttonPressed: false,
    buttonPressCount: null,
    seq: null,
    recordedAt: 0,
    rawOnline: true,
    ...overrides,
  };
}

function run(
  state: EngineState,
  nowMs: number,
  telemetryOverrides: Partial<NormalizedTelemetry> = {},
  seq: number | null = null,
): { state: EngineState; types: AlertType[]; reconnected: boolean; summaries: string[] } {
  const input: EngineInput = {
    telemetry: baseTelemetry({ ...telemetryOverrides, seq }),
    nowMs,
    thresholds: THRESHOLDS,
    device: DEVICE,
    makeId,
  };
  const result = evaluateTelemetry(state, input);
  return {
    state: result.state,
    types: result.alerts.map((alert) => alert.type),
    reconnected: result.reconnected,
    summaries: result.alerts.map((alert) => alert.summary),
  };
}

/* ------------------------------ Normalizer ------------------------------ */

{
  const now = 1_800_000_000_000;
  const parsed = normalizeTelemetry(
    { hr: 133.6, spo2: 88.4, updated_at: Math.floor(now / 1000), accelMagnitude: 0.12, buttonPressed: 0 },
    now,
  );
  check("normalizeTelemetry accepts hr/updated_at aliases", parsed !== null && parsed.heartRate === 134 && parsed.spo2 === 88);
  check("normalizeTelemetry parses unix-seconds timestamps", parsed?.recordedAt === Math.floor(now / 1000) * 1000);
  check("normalizeTelemetry rejects malformed field types", normalizeTelemetry({ heartRate: "fast", extra: true }, now) === null);
  check("normalizeTelemetry rejects out-of-range heart rate", normalizeTelemetry({ heartRate: 999 }, now) === null);

  const projection = sanitizePublicLive({
    heartRate: 78.4,
    spo2: 96.6,
    heartRateValid: true,
    spo2Valid: true,
    movementState: "steady",
    accelMagnitude: 0.0812,
    online: true,
    updatedAt: now,
  });
  check(
    "sanitizePublicLive only exposes derived scalars",
    JSON.stringify(Object.keys(projection).sort()) ===
      JSON.stringify(["accelMagnitude", "heartRate", "heartRateValid", "movementState", "online", "spo2", "spo2Valid", "updatedAt"]),
    Object.keys(projection).join(","),
  );
  check("sanitizePublicLive rounds readings", projection.heartRate === 78 && projection.spo2 === 97);
}

/* --------------------------------- Fall --------------------------------- */

{
  let state = createEngineState();
  const t0 = 1_000_000;
  let result = run(state, t0, {
    accelMagnitude: 3.1,
    gyroMagnitude: 220,
    impactDetected: true,
    impactG: 3.1,
    movementState: "impact",
    heartRate: 112,
  });
  state = result.state;
  const alert = result.types.includes("fall");
  check("fall: impact raises a critical fall alert", alert && result.summaries[0]?.includes("3.1 g"), result.summaries.join(" | "));

  result = run(state, t0 + 2_000, { accelMagnitude: 3.4, impactDetected: true, impactG: 3.4, movementState: "impact" });
  state = result.state;
  check("fall: cooldown suppresses repeated impacts", !result.types.includes("fall"), result.types.join(","));

  result = run(state, t0 + 16_000, { accelMagnitude: 2.8, gyroMagnitude: 140, movementState: "impact" });
  state = result.state;
  check("fall: impact after cooldown raises again", result.types.includes("fall"), result.types.join(","));

  let quiet = run(createEngineState(), t0, { accelMagnitude: 0.4, movementState: "motion" }).state;
  const motionResult = run(quiet, t0 + 1_000, { accelMagnitude: 0.5, movementState: "motion" });
  check("fall: ordinary motion does not raise a fall", !motionResult.types.includes("fall"), motionResult.types.join(","));
}

/* --------------------------- Abnormal heart rate ------------------------ */

{
  let state = createEngineState();
  const t0 = 2_000_000;
  let raised = false;
  for (let second = 0; second <= 12; second += 2) {
    const result = run(state, t0 + second * 1000, { heartRate: 138 }, second + 1);
    state = result.state;
    if (second < 10 && result.types.includes("abnormal_hr")) raised = true;
    if (second === 10) {
      check("abnormal_hr: fires once sustained for 10 seconds", result.types.includes("abnormal_hr"), result.types.join(","));
      check("abnormal_hr: summary carries reading and duration", result.summaries[0] === "HR 138 bpm for 10 seconds", result.summaries[0]);
      raised = result.types.includes("abnormal_hr");
    }
    if (second === 12) {
      check("abnormal_hr: cooldown suppresses immediate re-fire", !result.types.includes("abnormal_hr"), result.types.join(","));
    }
  }
  check("abnormal_hr: did not fire before the sustain window", raised);

  state = createEngineState();
  const t1 = 3_000_000;
  for (let second = 0; second <= 8; second += 2) {
    state = run(state, t1 + second * 1000, { heartRate: 138 }, second + 1).state;
  }
  const recovered = run(state, t1 + 10_000, { heartRate: 80 }, 99);
  check("abnormal_hr: brief spike below sustain window never fires", !recovered.types.includes("abnormal_hr"));

  state = createEngineState();
  const t2 = 4_000_000;
  let lowResult = run(state, t2, { heartRate: 44, heartRateValid: true }, 1);
  state = lowResult.state;
  for (let second = 2; second <= 10; second += 2) lowResult = run(state, t2 + second * 1000, { heartRate: 44, heartRateValid: true }, second + 1);
  check("abnormal_hr: bradycardia below hrLow fires too", lowResult.types.includes("abnormal_hr"), lowResult.types.join(","));

  state = createEngineState();
  let invalid = run(state, t2, { heartRate: 180, heartRateValid: false }, 1);
  state = invalid.state;
  for (let second = 2; second <= 12; second += 2) invalid = run(state, t2 + second * 1000, { heartRate: 180, heartRateValid: false }, second + 1);
  check("abnormal_hr: invalid pulse readings never fire", !invalid.types.includes("abnormal_hr"), invalid.types.join(","));
}

/* -------------------------------- Low SpO2 ------------------------------- */

{
  let state = createEngineState();
  const t0 = 5_000_000;
  let low: ReturnType<typeof run> | null = null;
  let early = false;
  for (let second = 0; second <= 10; second += 2) {
    const result = run(state, t0 + second * 1000, { spo2: 88 }, second + 1);
    state = result.state;
    if (second < 10 && result.types.includes("low_spo2")) early = true;
    if (second === 10) low = result;
  }
  check("low_spo2: fires after sustained desaturation", Boolean(low?.types.includes("low_spo2")), low?.types.join(","));
  check("low_spo2: did not fire early", !early);

  state = createEngineState();
  let invalid = run(state, t0, { spo2: 85, spo2Valid: false }, 1);
  state = invalid.state;
  for (let second = 2; second <= 12; second += 2) invalid = run(state, t0 + second * 1000, { spo2: 85, spo2Valid: false }, second + 1);
  check("low_spo2: invalid sensor readings never fire", !invalid.types.includes("low_spo2"), invalid.types.join(","));
}

/* -------------------------------- Pushbutton ----------------------------- */

{
  let state = createEngineState();
  const t0 = 6_000_000;
  let press = run(state, t0, { buttonPressed: true }, 1);
  state = press.state;
  check("button: rising edge fires", press.types.includes("button"), press.types.join(","));
  const held = run(state, t0 + 1000, { buttonPressed: true }, 2);
  state = held.state;
  check("button: holding the button does not re-fire", !held.types.includes("button"), held.types.join(","));
  run(state, t0 + 2000, { buttonPressed: false }, 3);
  state = run(state, t0 + 3000, { buttonPressed: false }, 4).state;
  const again = run(state, t0 + 20_000, { buttonPressed: true }, 5);
  state = again.state;
  check("button: release + press after cooldown fires again", again.types.includes("button"), again.types.join(","));

  let counted = run(createEngineState(), t0, { buttonPressed: true, buttonPressCount: 1 }, 1);
  counted = run(counted.state, t0 + 1000, { buttonPressed: false, buttonPressCount: 1 }, 2);
  const countedAgain = run(counted.state, t0 + 20_000, { buttonPressed: true, buttonPressCount: 2 }, 3);
  check("button: firmware press counter edge fires", countedAgain.types.includes("button"), countedAgain.types.join(","));
  const staleCount = run(counted.state, t0 + 30_000, { buttonPressed: true, buttonPressCount: 1 }, 4);
  check("button: stale press counter does not fire", !staleCount.types.includes("button"), staleCount.types.join(","));
}

/* --------------------------- Duplicates + offline ------------------------- */

{
  let state = run(createEngineState(), 1000, {}, 7).state;
  const duplicate = run(state, 2000, { heartRate: 140, impactDetected: true, impactG: 3 }, 7);
  check("duplicate seq snapshots are ignored", duplicate.types.length === 0, duplicate.types.join(","));

  state = run(createEngineState(), 7_000_000, { heartRate: 76 }, 1).state;
  const earlyOffline = evaluateOffline(state, 7_000_000 + 20_000, 30, DEVICE, makeId);
  check("offline: not raised before the timeout", earlyOffline.alert === null);

  const offline = evaluateOffline(state, 7_000_000 + 31_000, 30, DEVICE, makeId);
  state = offline.state;
  check("offline: raises one info alert after timeout", offline.alert?.type === "offline" && offline.alert.severity === "info");
  const secondOffline = evaluateOffline(state, 7_000_000 + 90_000, 30, DEVICE, makeId);
  check("offline: only one alert per disconnect", secondOffline.alert === null && secondOffline.state.offlineAlertActive);

  const resumed = run(state, 7_000_000 + 95_000, { heartRate: 74 }, 2);
  check("offline: next telemetry reports reconnected and clears the flag", resumed.reconnected && !resumed.state.offlineAlertActive);
}

console.log(`\n${checks - failures}/${checks} engine checks passed`);
if (failures > 0) process.exitCode = 1;
