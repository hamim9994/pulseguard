import { loadLocalEnv } from "@/lib/server/load-env";

loadLocalEnv();

import { getAdminApp, getAdminDatabase, hasFirebaseAdminCredentials } from "@/lib/firebase/admin";
import { getDeviceId, getFirebaseDatabaseUrl } from "@/lib/server/env";

/**
 * Writes synthetic ESP32 telemetry into /devices/{deviceId}/live so the worker
 * pipeline can be exercised without hardware.
 *
 * Usage:
 *   npm run sim:device -- --scenario normal
 *   npm run sim:device -- --scenario fall --duration 20
 *   npm run sim:device -- --scenario sos
 *   npm run sim:device -- --scenario tachy
 *   npm run sim:device -- --scenario hypoxia
 *
 * Scenarios:
 *   normal   steady vitals around 76 bpm / 97%
 *   fall     one impact snapshot (3.1 g, impact state) followed by stillness + elevated HR
 *   sos      one rising pushbutton press count
 *   tachy    sustained 138 bpm (abnormal_hr after the sustain window)
 *   hypoxia  sustained 88% SpO2 (low_spo2 after the sustain window)
 */

type Scenario = "normal" | "fall" | "sos" | "tachy" | "hypoxia";

function parseArgs(argv: string[]): { scenario: Scenario; durationSeconds: number; intervalMs: number } {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const part = argv[index];
    if (!part.startsWith("--")) continue;
    const [key, inline] = part.slice(2).split("=");
    const value = inline ?? argv[index + 1];
    if (inline === undefined) index += 1;
    args.set(key, value ?? "");
  }
  const scenarioRaw = args.get("scenario") ?? process.env.SIMULATE_SCENARIO ?? "normal";
  const scenarios: Scenario[] = ["normal", "fall", "sos", "tachy", "hypoxia"];
  const scenario = (scenarios as string[]).includes(scenarioRaw) ? (scenarioRaw as Scenario) : "normal";
  const durationSeconds = Number(args.get("duration") ?? 0) || 0;
  const intervalMs = Math.max(250, Number(args.get("interval") ?? 1000) || 1000);
  return { scenario, durationSeconds, intervalMs };
}

async function main(): Promise<void> {
  if (!hasFirebaseAdminCredentials()) {
    console.error(
      "[pulseguard] Firebase Admin credentials are missing. Set FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_DATABASE_EMULATOR_HOST in .env.local first.",
    );
    process.exitCode = 1;
    return;
  }

  const { scenario, durationSeconds, intervalMs } = parseArgs(process.argv.slice(2));
  const deviceId = getDeviceId();
  getAdminApp();
  const ref = getAdminDatabase().ref(`devices/${deviceId}/live`);
  console.log(`[sim] Writing ${scenario} telemetry to ${getFirebaseDatabaseUrl()} /devices/${deviceId}/live every ${intervalMs} ms`);
  if (durationSeconds > 0) console.log(`[sim] Will stop after ${durationSeconds}s`);

  let seq = 0;
  let buttonPressCount = 0;
  const startedAt = Date.now();

  const write = async () => {
    seq += 1;
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    let heartRate = 76 + Math.round(Math.sin(seq / 5) * 4);
    let spo2 = 97;
    let accelMagnitude = 0.08;
    let gyroMagnitude = 1.4;
    let movementState: "steady" | "motion" | "impact" = "steady";
    let impactDetected = false;
    let impactG: number | undefined;
    let buttonPressed = false;

    if (scenario === "fall") {
      if (elapsed === 2) {
        accelMagnitude = 3.1;
        gyroMagnitude = 220;
        movementState = "impact";
        impactDetected = true;
        impactG = 3.1;
        heartRate = 112;
      } else if (elapsed > 2) {
        heartRate = 104;
      }
    } else if (scenario === "sos") {
      if (elapsed === 2) {
        buttonPressCount += 1;
        buttonPressed = true;
      }
    } else if (scenario === "tachy") {
      heartRate = 138;
    } else if (scenario === "hypoxia") {
      spo2 = 88;
    } else if (seq % 11 === 0) {
      movementState = "motion";
      accelMagnitude = 0.46;
      gyroMagnitude = 22;
    }

    const payload: Record<string, unknown> = {
      heartRate,
      spo2,
      heartRateValid: true,
      spo2Valid: true,
      accelMagnitude,
      gyroMagnitude,
      movementState,
      impactDetected,
      buttonPressed,
      buttonPressCount,
      seq,
      online: true,
      updatedAt: Date.now(),
    };
    if (impactG !== undefined) payload.impactG = impactG;

    await ref.set(payload);
    console.log(
      `[sim] seq=${seq} hr=${heartRate} spo2=${spo2} accel=${accelMagnitude}g state=${movementState}${impactDetected ? " IMPACT" : ""}${buttonPressed ? " BUTTON" : ""}`,
    );
  };

  let stopped = false;
  const stop = () => {
    stopped = true;
    console.log("[sim] Stopped.");
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopped) {
    await write();
    if (durationSeconds > 0 && (Date.now() - startedAt) / 1000 >= durationSeconds) break;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  process.exit(0);
}

main().catch((error) => {
  console.error("[sim] Failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 100);
});
