# Checkpoint — 2026-12-24 — MAX30100 quiet window, `.sv` timestamps, 60 s offline, worker stale-cache fix

## Goal

Make the real ESP32-C3 wearable produce valid HR/SpO2 that survive the network round-trip, remove NTP dependence from `updatedAt`, widen the offline timeout for the slower upload cadence, and verify the live data plane end to end.

## Decisions

- **Quiet 20 s MAX30100 measurement window** instead of continuous `pox.update()` + 1 Hz HTTP:
  - 5 s warm-up ignored, then `getHeartRate()` / `getSpO2()` sampled once per second for 15 s.
  - Median of valid samples separately per metric; require ≥5 valid samples per metric; HR valid only 30–220 bpm, SpO2 valid only 50–100%; otherwise `0` + `*Valid:false`.
  - Rationale: the MAX30100 library drains a 16-sample FIFO (160 ms at 100 Hz) in `update()`, and beat timestamps use `millis()` during processing. Blocking HTTPS/TLS + Wi-Fi publishes stalled the loop and corrupted HR/SpO2. Uploads now happen only between windows; every successful publish restarts the measurement window.
  - Immediate publishes remain for: online transition, SOS press edge (immediate) and the follow-up release `false` snapshot, and impact. Failure keeps the pending snapshot with ~5 s retry backoff.
  - `[pox]` diagnostics every ~5 s (raw hr/spo2, red LED bias, window second, valid sample counts, last medians) and `[vitals] window done` on completion. IR LED stays `MAX30100_LED_CURR_11MA`; next step if raw values stay 0 is 24 mA then a standalone continuous-`pox.update()` sketch; never `shutdown()/resume()`.
  - Restore `Wire.setClock(100000)` and 50 ms timeout after `pox.begin()`, SSD1306 init and MPU init (libraries raise it to 400 kHz).
- **`updatedAt` via RTDB server placeholder**: every PUT body contains `"updatedAt":{".sv":"timestamp"}`. RTDB resolves it to numeric epoch ms on write, so no NTP dependency. NTP stays only for the OLED `NTP` indicator. Worker uses receive time for DB `recorded_at`, public `updatedAt`, and offline detection.
- **60 s offline timeout** (`OFFLINE_AFTER_SECONDS=60`): fits the ~20 s upload window (three windows of margin for one failed/late publish). Changed `.env.local`, new `.env.example`, code fallbacks (`getOfflineAfterSeconds(60)`), `db/schema.ts` default, generated + applied migration `0001_cold_arclight.sql`, and the existing `esp32-living-room` device row.
- **Worker stale-cache guard**: RTDB `value` fires with the existing node on subscribe. A worker restart used to treat a stale cached node as a fresh sample (fake `online:true` for 60 s, duplicate sample, duplicate offline alert on each restart). The first callback is now accepted only if the raw device timestamp resolves to ms and is within the device `offline_after_seconds`; otherwise the worker publishes `online:false` from last known values, skips sample insert/alerts, seeds the watchdog from the device timestamp, and reconciles any open offline alert from PostgreSQL (`active` or `acknowledged`) so it neither duplicates nor drops it.
- Sustained HR/SpO2 alert granularity now advances per received snapshot (~20 s on firmware); no engine logic change was needed.

## Files changed

- `firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino` — quiet-window state/constants, `computeVitals`, `medianOrZero`, `restartMeasureWindow`, `serviceMeasure`, `[pox]`/`[vitals]` logs, Wire restore, `.sv` timestamp, scheduling via `uploadDue`/`immediatePublish`, removed `PUBLISH_PERIOD_MS`/`nextPeriodicAt`/`getEpochMs`.
- `db/schema.ts` — `offline_after_seconds` default 60.
- `db/migrations/0001_cold_arclight.sql` — generated `ALTER TABLE "devices" ALTER COLUMN "offline_after_seconds" SET DEFAULT 60;`.
- `lib/server/env.ts` — `getOfflineAfterSeconds(fallback = 60)`.
- `lib/server/store.ts` — `getOfflineAfterSeconds(60)`; new `getLatestOpenOfflineAlert(deviceId)`.
- `worker/index.ts` — fallback 60; `deviceTimestampMs`; stale initial snapshot handling (`initialSnapshotPending`, `handleStaleInitialSnapshot`).
- `.env.local` (not committed) — `OFFLINE_AFTER_SECONDS=60`.
- `.env.example` (new, cross-scope: copilot docs/QA area) — secrets-free template, `NEXT_PUBLIC_DATA_MODE=demo`, `OFFLINE_AFTER_SECONDS=60`, all keys referenced by `docs/CONTRACTS.md` §6.
- Docs: `docs/CONTRACTS.md`, `docs/SPEC.md`, `README.md`, `firmware/README.md`, `docs/HANDOFF.md`, `docs/STATUS/codex.md`, this checkpoint.

## Verification evidence

- Firmware compile (arduino-cli, FQBN `esp32:esp32:esp32c3:UploadSpeed=115200,CDCOnBoot=cdc,CPUFreq=160,FlashFreq=80,FlashMode=qio,FlashSize=4M,PartitionScheme=default,DebugLevel=none,EraseFlash=none,JTAGAdapter=default,ZigbeeMode=default`, build dir `C:\Users\hamim\AppData\Local\Temp\opencode\pg-fw-build-fqbn-check`): exit 0, no warnings/errors, `1,233,369` bytes (94% flash), `40,448` bytes (12% RAM).
- **Upload failed**: `COM5` disappeared; `[System.IO.Ports.SerialPort]::GetPortNames()` is empty and no USB serial/Espressif/CH34/CP210 device is present. Latest build is **not flashed**; board runs the earlier bring-up build if powered.
- `.sv` live test: unauthenticated `PUT /devices/pg-sv-test/live.json` with `{"heartRate":77,"spo2":98,"updatedAt":{".sv":"timestamp"}}` → HTTP 200 with `updatedAt:1798081643318`; Admin SDK read confirmed `typeof === "number"` and finite; scratch node deleted.
- PostgreSQL (local `.pgdata` on 5433): `db:migrate` applied `0001`; column default = 60 and device row `esp32-living-room` `offline_after_seconds = 60`, `public_enabled = true`.
- Stack running: `scripts\pg-start.cmd`; production server on `:3100`; worker. `/api/health` → `{"ok":true,"mode":"live","database":true,"firebaseAdmin":true,"webPush":true}`.
- Real old-firmware telemetry arrived earlier during bring-up and flowed through: public live showed `online:true`; worker inserted sample (`519` total, latest real gyro `4.81`); watchdog at 60 s logged `[watchdog] No telemetry for 60s from esp32-living-room`, published offline alert, Web Push sent 1 notification; public live went `online:false`.
- Stale-cache fix live: worker restart log `Ignored cached RTDB snapshot (device timestamp 4203s old; offline threshold 60s) — publishing offline state`; public live immediately `online:false` with fresh worker timestamp; `telemetry_samples` stayed 519; alerts stayed 20; single active offline alert `alt-47287ad1-2100-42cb-9bf4-fcfad6e73184` (old duplicate `alt-08da29ab-86d2-4178-8957-66717acb3be3` resolved in DB).
- Checks after final edits: `npm run typecheck` pass; `npm run test:engine` 30/30; `npm run build` pass (Next.js 16.5.3, live env); `npm run test:live` 8 passed / 0 failed on `:3100`.

## Open items

1. **Flash the latest build** once the ESP32-C3 enumerates on USB serial; run the hardware checklist in `firmware/README.md` (Serial 115200: online, immediate publish, `[pox]` every 5 s, quiet 20 s window with valid HR/SpO2, `.sv` numeric `updatedAt`, SOS edge, impact/fall, unplug >60 s → offline alert, reconnect → auto-resolve).
2. **MAX30100 valid readings unconfirmed on hardware.** If `[pox]` shows raw 0s after flashing: try `POX_IR_LED_CURRENT = MAX30100_LED_CURR_24MA` (then 50 mA), check finger contact, and/or a standalone continuous-`pox.update()` sketch with no Wi-Fi/OLED.
3. **Keep-alive after 20 s idle untested.** If the first upload after a quiet window fails and the 5 s retry succeeds, set `http.setReuse(false)`.
4. Web Push delivery to a real subscribed browser; persist active public-alert id across worker restarts (currently reconciled from PostgreSQL for offline alerts and re-published from DB if needed); retention/rollup jobs; rotate legacy RTDB secret.

## Next command

```powershell
# after reconnecting the board; find its port first
[System.IO.Ports.SerialPort]::GetPortNames()
& 'C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe' upload -p COM<port> `
  --fqbn 'esp32:esp32:esp32c3:UploadSpeed=115200,CDCOnBoot=cdc,CPUFreq=160,FlashFreq=80,FlashMode=qio,FlashSize=4M,PartitionScheme=default,DebugLevel=none,EraseFlash=none,JTAGAdapter=default,ZigbeeMode=default' `
  --input-dir 'C:\Users\hamim\AppData\Local\Temp\opencode\pg-fw-build-fqbn-check'
```
