# PulseGuard — Handoff

**Last updated:** 2026-12-25 (published as private GitHub repo `hamim9994/pulseguard`; README rewrite with screenshots + architecture diagram; `.env.example` restored; live stack running on :3100, device online since 09:37:44)

Read this first, then your own `docs/STATUS/<agent>.md`, then `docs/SPEC.md` and `docs/CONTRACTS.md`.

---

## What was just done

### GitHub publish (2026-12-25, latest)

- Published the project with **GitHub Copilot CLI** (`copilot.exe` 1.0.129) to private repository **https://github.com/hamim9994/pulseguard** (`main`; workspace is a Git repo again with `origin` set, no Vercel/GitHub Pages deployment created).
- Initial commit `385041a` (`feat: initialize PulseGuard repository`) contains 103 files. Copilot initialized `main`, scanned staged content for credentials, created the private repo through the GitHub API using the existing Git Credential Manager login, committed and pushed. `git ls-remote` and GitHub API confirmed the same commit and `private=true`.
- Copilot's first preflight paused before committing because `.env.example`'s `DATABASE_URL` reused the local password from `.env.local`; the template now uses the placeholder `change-me` (`postgresql://pulseguard:change-me@127.0.0.1:5433/pulseguard`). Re-run passed with no credential matches.
- Not tracked/committed (verified ignored): `.env.local`, `secrets/`, `.pgdata/`, `.next/`, `node_modules/`, `screenshots/`, `.vercel/`, `.agents/`, `.claude/`, `skills-lock.json`, `*.log`, `*.tsbuildinfo`. Included: `.env.example`, `README.md`, `docs/images/` (4 screenshots + `architecture.svg`), `app/`, `components/`, `lib/`, `db/`, `worker/`, `firmware/`, `scripts/` and docs.
- The backend still runs locally only (PG 5433 + Next server on `:3100` + worker). Pushing to GitHub does not deploy or run the worker/database; do not connect Vercel unless the user explicitly asks.

### README rewrite with screenshots + architecture diagram (2026-12-25)

- Rewrote the root [`README.md`](../README.md) as a contributor-facing guide: product summary, screenshot gallery, architecture diagram and data flow, zero-config demo quick start, step-by-step live mode (env, PostgreSQL, Firebase rules, build/run, worker, simulator, Web Push), ESP32-C3 wiring/behavior, alert-rules table, routes/API, verification commands, scripts, project layout, security/privacy, limitations and documentation links.
- Added the hardware prototype photo (`screenshots/heardware.jpeg` → `docs/images/hardware-prototype.jpeg`) to the ESP32-C3 firmware section of `README.md`.
- Added README images under [`docs/images/`](../docs/images):
  - `dashboard-overview.png`, `public-live.png`, `alert-history.png`, `device-settings.png` — copied from the curated 1440px demo-mode captures in `screenshots/` (user chose existing demo screenshots plus a diagram; hardware photo added on 2026-12-25 from `screenshots/heardware.jpeg`).
  - `architecture.svg` — hand-authored 1280×700 SVG showing wearable/simulator → private RTDB → worker (validate, alert engine, PostgreSQL, public projection, Web Push) → public RTDB → browsers, plus caregiver browser ↔ Next.js app ↔ PostgreSQL. Rendered in headless Chrome to verify layout/labels.
- Restored root `.env.example`, which was missing from the workspace after the Copilot rollback. Content was recovered from the Copilot session event log and checked against `lib/server/env.ts`, `lib/firebase/*`, `worker/index.ts` and the QA scripts; it matches the 60 s offline default and `heartrealtime` Firebase config and contains no real credentials.
- Synced [`firmware/README.md`](../firmware/README.md) with the flashed 2026-12-24 build and the MPU burst-validation / MAX30100 FIFO-recovery / temporary raw-diagnostic behavior.
- Verification: all README relative links/images resolve (14/14); README has no secrets or machine-specific paths; `.env.example` is the only tracked env template (`.env*` except `.env.example` remain gitignored). No application code, API, RTDB, DB or environment contract changed.

### Backend outage after Copilot deploy attempt (2026-12-25, latest)

- **What Copilot did (VS Code agent session `acca9708…`):** on 2026-12-24 11:35–11:50 it initialized Git, pushed a private GitHub repo `hamim9994/pulseguard`, created a Vercel project and deployed it. The deployment was in demo mode; after the user asked for live data at 11:53, Copilot added only the `NEXT_PUBLIC_*` keys (Firebase RTDB public channel, no DB/worker) to Vercel and redeployed. After the user asked to undo it at 20:58, Copilot deleted the Vercel project and GitHub repo, removed `.git`/`.vercel`, and removed the Vercel-added `VERCEL_OIDC_TOKEN` from `.env.local` (21:03). **No source code was changed**; `README.md`, `.gitignore` and docs edits were the only repo file changes and remain. Workspace is again not a Git repo.
- **Why the device/page showed offline:** the local backend had already died at **2026-12-24 12:03:56** when Windows terminated the PostgreSQL processes (same `0x40010004` / `0xC000026B` exceptions as 2026-12-19, consistent with sleep/shutdown/power loss). PostgreSQL on 5433, `next start`, and the worker have no auto-start, so they stayed down. The last worker write to `/public/hamim-home/live` was `updatedAt:1798092175433` (`online:false`, 12:02:55) with open offline alert `alt-f07ba266-fae4-41a4-a332-9bbb5288393f`. The device kept publishing directly to RTDB `/devices/esp32-living-room/live` until `updatedAt:1798130307469` (2026-12-24 22:38:27 +06, `seq:4`, `online:true`, HR 58 valid, SpO2 invalid) but nothing projected it to `/public/*`, so the live-mode Vercel page correctly displayed "Device offline". Vercel cannot run the worker or local PostgreSQL; only the local stack feeds the public channel.
- **Restored 2026-12-25 ~09:34–09:37 +06:** started local PG 5433 via `scripts\pg-start.cmd` (crash recovery to last LSN, "database system is ready"); `npm run typecheck` pass; `npm run test:engine` 30/30; `npm run build` pass (BUILD_ID `eMhJ-7zwEOpkH0-vn0ah0`); started `npm run start -- --port 3100` and `npm run worker` as hidden processes (wrappers 5212 and 13036; logs `%TEMP%\opencode\pg-server.{out,err}.log`, `pg-worker.{out,err}.log`). `/api/health` → `{"ok":true,"mode":"live","database":true,"firebaseAdmin":true,"webPush":true}`. Worker startup logged `Ignored cached RTDB snapshot (device timestamp 39492s old; offline threshold 60s) — publishing offline state`; `/public/hamim-home/live` now `online:false`, `updatedAt:1798169799899`; public alert remains active offline alert `alt-f07ba266-…`. `node scripts/live-check.mjs http://localhost:3100` → **8 passed, 0 failed**.
- **Device reconnected 2026-12-25 09:37:44 +06:** without any reflash/serial action (still no COM port enumerated; board is powered separately), the device published fresh telemetry (`seq:2`, `updatedAt` now live), the worker logged `[device] Telemetry resumed after an offline gap`, resolved the open offline alert `alt-f07ba266-…` at 09:37:44, cleared `/public/hamim-home/alert` to `null`, published `/public/hamim-home/live` with `online:true` and began inserting samples every ~20 s again. First boot publish was classified `impact` (0.405–0.52 g, below the 2.2 g fall threshold → no fall alert), then steady 0.098 g. HR/SpO2 are currently `0` with `*Valid:false` (no finger on the MAX30100). Two older alerts from 2026-12-24 remain active for caregiver review: button `alt-ce9d9562-…` (12:00:34) and abnormal_hr `alt-bd9c1116-…` (10:05:13).
- **Firmware state carried over from 2026-12-24 hardware debugging:** quiet-window firmware, MPU burst-read validation, and MAX30100 FIFO overflow reset were compiled and flashed to COM5 (latest build `1,233,823` bytes / 94% flash, `40,456` bytes / 12% RAM). `firmware/README.md` now records this flashed build and both fixes (updated 2026-12-25). Temporary `PULSEOXIMETER_DEBUGGINGMODE_RAW_VALUES` (`R:` lines) and `[mpu]` raw diagnostics are still enabled. Valid HR/SpO2 was not confirmed: raw capture showed IR ~2–16 counts (dark/contact-less), likely finger not covering the optical window; next signal fallback is `MAX30100_LED_CURR_24MA` then `50MA`.

### README rewrite (2026-12-24)

- Replaced the workspace-specific, repetitive root `README.md` with a professional contributor-facing guide.
- The rewrite now separates zero-config demo mode, live infrastructure setup, application routes/API, architecture, firmware, verification commands, security/privacy and prototype limitations.
- Removed machine-specific credential, service-account and local process details from the public-facing README; current workspace status remains in this handoff.
- Verified that every README link points to a repository file and that the documented npm scripts match `package.json`.

### MAX30100 quiet-window firmware, 20 s cadence, 60 s offline + stale-cache fix (2026-12-24, latest)

- **Firmware (`firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino`):** replaced 1 Hz HTTP polling with a quiet **20 s measurement window**: 5 s warm-up ignored, then `getHeartRate()`/`getSpO2()` sampled 1×/sec; at window end median of valid samples per metric (min 5 valid, HR 30–220, SpO2 50–100), else 0 + `*Valid:false`. Upload happens only after a window completion or immediately on online transition/SOS (`true` → release `false`)/impact; success restarts the window, failure keeps retry backoff 5 s. `[pox]` diagnostics every ~5 s (raw hr/spo2, red bias, window sec, valid sample counts, last median) + `[vitals] window done` log. Restores `Wire.setClock(100000)`/50 ms timeout after SSD1306, MAX30100 `begin()` (which forces 400 kHz) and MPU init. Payload now sends `"updatedAt":{".sv":"timestamp"}` (NTP only feeds the OLED `NTP` indicator); still omits `buttonPressCount`/`impactG`; IR LED stays 11 mA (`POX_IR_LED_CURRENT`; next try `MAX30100_LED_CURR_24MA`). Compiled cleanly: **1,233,369 bytes (94% flash), 40,448 bytes (12% RAM)**. **NOT FLASHED**: no serial port/board was enumerated at handoff (`COM5` disappeared before upload; `arduino-cli upload` failed with port missing). The board still runs the previous bring-up build if powered.
- **`.sv` timestamp verified live:** unauthenticated `PUT /devices/pg-sv-test/live.json` with `{"heartRate":77,"spo2":98,"updatedAt":{".sv":"timestamp"}}` returned HTTP 200 with numeric `updatedAt:1798081643318`; Admin SDK read `typeof updatedAt === "number"`; scratch node deleted.
- **Offline timeout 60 s (`OFFLINE_AFTER_SECONDS=60`):** updated `.env.local` (gitignored), recreated the missing `.env.example` with 60 (cross-scope: copilot area), code fallbacks in `lib/server/env.ts` (`getOfflineAfterSeconds`), `lib/server/store.ts`, `worker/index.ts`, default in `db/schema.ts`, generated + applied `db/migrations/0001_cold_arclight.sql` (`ALTER TABLE devices ALTER COLUMN offline_after_seconds SET DEFAULT 60`), and updated the existing `esp32-living-room` row to 60. Verified DB column default and row are both 60. Local PostgreSQL cluster `.pgdata` on 5433 was started.
- **Worker startup stale-cache bug found + fixed (`worker/index.ts`, `lib/server/store.ts`):** RTDB `on("value")` immediately returns the currently stored device node. Previously every worker start treated that cached node as a fresh sample (stamped with receive time), making an offline device appear `online:true` for 60 s, inserting another sample at restart time, and raising a duplicate offline alert on every restart (two duplicate active alerts were observed at 09:05 and 09:12 local). Fix: the first `value` callback is marked initial; `handleTelemetry(raw, isInitialSnapshot)` accepts it only when the raw device timestamp (`updatedAt`/`updated_at`/`recordedAt`, resolved to ms) is present and age ≤ device `offline_after_seconds`. Otherwise `handleStaleInitialSnapshot()` skips the sample/alerts, publishes an `online:false` snapshot retaining last values (fresh worker `updatedAt`), seeds `engineState.lastTelemetryAt` from the device timestamp (or threshold + 1 s ago) so the watchdog can raise an alert if none is open, and reconciles an open offline alert via new `getLatestOpenOfflineAlert(deviceId)` (sets `offlineAlertActive`/`publicAlertId`, no duplicate). Old duplicate active alert `alt-08da29ab-…` was resolved, keeping `alt-47287ad1-…` active for the genuinely offline device.
- **Verified live startup behavior:** raw `/devices/esp32-living-room/live` has `seq:28`, `updatedAt:1798077830416` (~68 min stale), `online:true`. After worker restart the log shows `Ignored cached RTDB snapshot (device timestamp 4203s old; offline threshold 60s) — publishing offline state`; `/public/hamim-home/live` immediately became `online:false` with fresh worker `updatedAt:1798082033069`; `telemetry_samples` stayed 519 and alerts stayed 20 across the restart; `/public/hamim-home/alert` matches the single active offline alert `alt-47287ad1-…`.
- **Raw device node note:** its `online:true`/`updatedAt` is the device's last old-firmware write (it stopped updating around 02:03 UTC); new firmware will overwrite it with `.sv` timestamps and 20 s windows when reflashed/powered.
- **Verification commands:** `npm run typecheck` pass; `npm run test:engine` 30/30; `npm run db:generate` → 0001, `npm run db:migrate` applied; `npm run build` pass; `npm run test:live` **8 passed, 0 failed** against the live server on `:3100`; `npm run worker` running; `scripts/pg-start.cmd` started PG 5433. `/api/health`: `{ok:true, mode:"live", database:true, firebaseAdmin:true, webPush:true}`.
- **Processes at handoff:** server wrapper PID 20156 (npm `run start -- --port 3100`; listener PID 15428), worker wrapper PID 14868; logs at `C:\Users\hamim\AppData\Local\Temp\opencode\pg-server.{out,err}.log` / `pg-worker.{out,err}.log`; local PG cluster on 5433. PIDs change if restarted.
- **Docs updated:** `firmware/README.md`, `README.md`, `.env.example` (new), `docs/CONTRACTS.md` (§1.1 cadence/timestamp/cached-node, §1.2, §2 defaults, §5 schema, §6 env), `docs/SPEC.md` (§3 offline/cadence/restart, §7 sample cadence), `docs/STATUS/codex.md`, checkpoint `docs/checkpoints/2026-12-24-max30100-quiet-window.md`. Earlier sections below describing 1 Hz publishing, NTP-only `updatedAt` and a 30 s offline default are superseded by this section.

### ESP32-C3 hardware bring-up (2026-12-24)

- **Diagnostics added to the sketch:** reset reason (`[boot] reset reason`), targeted I2C probe (`[i2c] probe SDA=GPIO9 SCL=GPIO8: ACK at 0x3C 0x57 0x68`), per-sensor state lines including MPU raw `WHO_AM_I` (`[sensor] SSD1306=ready MAX30100=ready MPU6050=init-failed (WHO_AM_I=0x70)`), saved-network failure status (`[wifi] saved network '...' failed (status=6)`), and a 10 s portal heartbeat (`[portal] alive: mode=AP_STA ap='PulseGuard-Setup' ip=192.168.4.1 stations=0 tx=34 heap=...`).
- **Actual working I2C pins are `SDA=GPIO9`, `SCL=GPIO8`** (the sketch had `PIN_SDA=9`, `PIN_SCL=8`; earlier docs/comments and the hardcoded probe text said GPIO8/GPIO9 and were wrong). Verified on hardware: ACK at `0x3C` (SSD1306), `0x57` (MAX30100) and `0x68` (MPU). Sketch comments, probe text and docs now match the constants; **do not swap the pins** without rewiring.
- **SuperMini AP visibility / TX fix:** some ESP32-C3 SuperMini boards have a poorly matched onboard antenna; at full TX power the SoftAP is invisible and STA auth stalls. The sketch now caps TX power at `WIFI_POWER_8_5dBm` (`applyWifiTxPower()` after `WiFi.mode`, `WiFi.begin` and `softAP`; logs `tx=34`). Verified: after flashing, Windows `netsh wlan show networks` found `PulseGuard-Setup` at 79% signal on channel 1, WPA2.
- **MPU6050 clone support:** board module ACKs at `0x68` but its `WHO_AM_I` (reg `0x75`) is `0x70` (MPU6500/MPU9250 family), not `0x68`; the Electronic Cats `MPU6050::testConnection()` only accepts 0x34/0x0C/0x3A masked IDs and rejected it. Firmware now accepts raw IDs `0x68` and `0x70`–`0x74` and logs `[sensor] MPU6050-compatible WHO_AM_I=0x70 accepted` / `[sensor] MPU6050 ready`; Serial stayed clean (no all-zero fallback) over 45 s, so accel/gyro reads are live.
- **Verified on hardware (COM5, ESP32-C3 rev v0.4, 4 MB):** `[sensor] SSD1306 ready`, `[sensor] MAX30100 ready`, `[sensor] MPU6050 ready`; `[portal] softAPConfig=ok softAP=ok tx=34 ip=192.168.4.1`; `[portal] alive` every 10 s. Saved NVS network `FAHIM` (2.4 GHz, ch 6, visible from PC at 92%) still times out (`status=6`) at boot, so the saved password/NVS entry likely differs from the current `FAHIM` password — re-enter it through the portal (never store credentials in source/docs).
- **Not yet verified physically:** phone/laptop joining `PulseGuard-Setup`, captive portal page + `/scan`, successful join to `FAHIM` (or any 2.4 GHz AP), OLED legibility of all screens, actual MAX30100 HR/SpO2 readings on a finger, SOS button edge, impact detection, and RTDB publish -> worker -> dashboard end to end.
- **Compile:** arduino-cli exit 0, `1,231,263` bytes (93%) flash, `40,416` bytes (12%) RAM; flashed via `arduino-cli upload -p COM5 --fqbn "esp32:esp32:esp32c3:UploadSpeed=115200,CDCOnBoot=cdc,..." --input-dir C:\Users\hamim\AppData\Local\Temp\opencode\pg-fw-build-fqbn-check` (build dir).

### ESP32-C3 firmware (2026-12-23)

- Added `firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino` (Arduino sketch, ~1,480 lines) and `firmware/README.md` (wiring, board/library setup, hotspot portal guide, payload table, troubleshooting, backend test steps). An earlier handoff note referred to `esp32_code/PulseGuardESP32.ino`; that folder was empty and has been removed — `firmware/` is now the single firmware location.
- **Hardware mapping:** ESP32-C3 SuperMini; shared I2C `SDA=GPIO9`, `SCL=GPIO8` at 100 kHz with 50 ms timeouts (corrected 2026-12-24; earlier text here said GPIO8/GPIO9); SSD1306 0.96" 128×64 OLED at `0x3C` (400 kHz during transfers, 100 kHz idle); MAX30100 at `0x57` (IR LED 11 mA); MPU6050 at `0x68` (±2 g, ±250 °/s, 42 Hz DLPF; clones with `WHO_AM_I` `0x70`–`0x74` accepted); SOS pushbutton on `GPIO10` to GND, internal pull-up, debounced 45 ms.
- **Self-hosted Wi-Fi setup hotspot + captive portal:** `PulseGuard-Setup` / `pulseguard123`, AP IP `192.168.4.1`, wildcard DNS + 302 on unknown URLs, routes `GET /` (setup page matching PulseGuard tokens, ASCII-only, SSIDs rendered with `textContent`), `GET /scan` (2.4 GHz scan JSON, deduped by strongest RSSI), `GET /status`, `POST /save` (validates SSID 1–32, password empty or 8–63; writes NVS; replies `{"ok":true}` then joins). Only core-bundled `WiFi`, `WebServer`, `DNSServer`, `Preferences` — no external Wi-Fi manager library, no home Wi-Fi credentials in source.
- **Portal/NVS flow:** credentials stored via `Preferences` namespace `pulseguard` (`ssid`/`pass`). First boot with no credentials opens the portal (never auto-closes). Holding GPIO10 ~1.5 s at power-on forces the portal (also never auto-closes; boot debouncer is seeded from pin level so holding through boot creates no phantom SOS edge). Saved credentials are used on normal boot with a 15 s timeout (fail-fast error state ~1.2 s). Portal joins keep AP+STA up; success shows "Connected" for ~1.6 s then stops DNS/WebServer/AP; errors (wrong password, network not found, timeout ~18 s) stay in the portal with an error message. Runtime Wi-Fi loss keeps sampling, retries the saved network every ~8 s, and opens an auto-closing portal after 30 s; if the saved network returns, the hotspot closes itself.
- **Independent sensors:** non-blocking init/retry every ~3 s for OLED, MAX30100 and MPU6050 (no `while(1)` loops). MAX30100 valid only when ready and HR 30–220 / SpO2 50–100; otherwise sends `0` with `*Valid:false`. MPU treats all-zero reads as failed (marks not ready after ~1 s, retries); missing sensors report 0/steady. OLED refreshes ~500 ms in setup/online/offline variants (HR, SpO2, accel g, gyro °/s, movement, SOS state, `seq`, POX/MPU status, IP, NTP, fail count).
- **Payload semantics (no backend/contract changes):** emitted object matches `telemetrySchema` in `lib/contracts.ts`: `heartRate` 0–300 int, `heartRateValid`, `spo2` 0–100, `spo2Valid`, `accelMagnitude` 0–64 g (dynamic = `|norm/16384 − 1|`), `gyroMagnitude` 0–8000 °/s, `movementState` (`steady`/`motion`/`impact` using 0.8 g, 0.4 g + 90 °/s, 0.25 g / 35 °/s thresholds), `impactDetected:false` (field always false; `impactG` omitted so the engine uses `accelMagnitude`), `buttonPressed`, `seq`, `online:true`, and `updatedAt` epoch ms only after NTP sync (omitted when unsynced, never 0).
- **SOS button:** strict `true` → acked 2xx → `false` follow-up alternation; pending press survives failed publishes with 5 s retry backoff; a press arriving while the release is pending triggers an immediate `true` after the `false` is acked. `buttonPressCount` is intentionally omitted so reboot counter resets cannot cause false SOS alerts.
- **Impact latch:** on an impact the firmware latches peak dynamic g/gyro and forces an immediate publish with `movementState:"impact"` (re-trigger rate-limited ~800 ms); latch/peaks clear only after a successful publish, so the worker's fall rule sees the peak.
- **Transport/time:** HTTPS `PUT` via `WiFiClientSecure` (`setInsecure()` prototype) + `HTTPClient` keep-alive (`setReuse(true)`, connect timeout 5 s, read timeout 7 s, handshake timeout 6 s) to `https://heartrealtime-default-rtdb.firebaseio.com/devices/esp32-living-room/live.json`; 2xx responses drained with `getString()`; any failure calls `http.end()` + `tlsClient.stop()` and re-begins on the next attempt. 1 Hz + immediate publishes; NTP via `configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com")` with 60 s re-request until synced.
- **Libraries / board:** compiled with the bundled Arduino CLI (`C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe`) against `esp32:esp32:esp32c3:CDCOnBoot=cdc` using `esp32` core 3.3.12, `MAX30100_milan` 1.3.0 (`MAX30100_PulseOximeter`), `MPU6050` 1.4.5, `Adafruit SSD1306` 2.5.18 + GFX/BusIO. Doc warns to remove the legacy `MAX30100` 1.0 library. Not yet flashed or tested on physical hardware (sensor readings, OLED, phone captive portal, real SOS/impact through the live worker remain outstanding).
- **Library naming correction (2026-12-24):** the IMU library is listed in Arduino Library Manager as **`MPU6050` by Electronic Cats** (1.4.5) — it is the published Electronic Cats fork of the I2Cdevlib `MPU6050` library and bundles `I2Cdev` inside `src/`; there is no Library Manager entry called "MPU6050 (Jeff Rowberg / I2Cdevlib)". Docs/sketch header updated with exact Library Manager names and alternatives to avoid (`Adafruit MPU6050`, `MPU6050_light`, `MPU6050_tockn`, lowercase `mpu6050`). Other libraries verified against the Library Index: `MAX30100_milan` 1.3.0 (not legacy `MAX30100` 1.0), `Adafruit SSD1306` 2.5.18 (depends on `Adafruit GFX Library` 2.0.1 → `Adafruit BusIO` 1.17.4). 
- **Cross-scope edits in this pass:** `firmware/**` (new), `firmware/README.md` (new), `README.md` and `docs/HANDOFF.md` / `docs/STATUS/codex.md` (firmware docs were stale, pointing at `esp32_code/`); removed empty `esp32_code/` folder. No app source, API, RTDB or DB contract changed.

### Live wiring (second pass, 2026-12-19)

The workspace now has real credentials wired into `.env.local` (gitignored) and the live stack has been exercised end to end:

- **`.env.local`** — `NEXT_PUBLIC_DATA_MODE=live`, device/public IDs, `DATABASE_URL`, `AUTH_SECRET`, admin seed account (`hamim@pulseguard.local` / `pulseguard`), `SEED_DEMO_HISTORY=1`, Firebase web config for project `heartrealtime` (from the existing web app "Heart Realtime Dashboard", appId `1:532281472385:web:3d5ae078c1500ab07fa480`), `FIREBASE_SERVICE_ACCOUNT_PATH=./secrets/firebase-service-account.json`, the legacy RTDB database secret as `FIREBASE_DATABASE_SECRET` (reference only — app code does not read it), and generated VAPID keys + `AUTH_SECRET`.
- **`secrets/firebase-service-account.json`** — the service account JSON supplied by the user (gitignored via `secrets` in `.gitignore`).
- **RTDB rules deployed** — `database.rules.json` applied via REST `PUT /.settings/rules.json?auth=<database secret>`; `/public/*` is publicly readable, `/devices/{id}/live` is write-only, everything else denied. `public/hamim-home/enabled` was initialized to `true`.
- **Local PostgreSQL cluster** — the pre-installed `postgresql-x64-18` service on port 5432 requires a superuser password that is not available (tried the provided secret/PGPASSWORD — auth failed), and the service is not restartable without elevation. A dedicated project-local cluster was created in `.pgdata` (gitignored) via `initdb` on **port 5433** with role/password `pulseguard` and database `pulseguard`. Start/stop with `scripts\pg-start.cmd` / `scripts\pg-stop.cmd` (it is not registered as a Windows service and does not auto-start after reboot).
- **Migrations + seed applied** to that cluster: 6 tables, device `esp32-living-room`, caregiver account, 13 fixture alerts + 505 telemetry samples across 7 days.
- **Code tweaks** — `lib/firebase/admin.ts` now reads `FIREBASE_SERVICE_ACCOUNT_PATH` itself and passes the parsed object to `cert()` (removes the `keyFilename` deprecation warning); emulator namespace default changed to `heartrealtime` in `admin.ts` and `lib/server/env.ts`; `.env.example` corrected (project id/auth domain, local cluster comments, legacy secret note).
- **New QA** — `scripts/live-check.mjs` (`npm run test:live`) signs in against a live-mode server and verifies session redirect, login, database-backed overview, alerts page, device settings, settings page and the public Firebase channel; filters two benign third-party console messages (favicon; Firebase SDK's `unload` Permissions-Policy notice from Chrome).

### Initial build (first pass, 2026-12-19)

The app is feature-complete for demo mode and implemented end-to-end for live mode:

- **Experience** — public live page (`/`, `/live/[publicId]`), login, dashboard shell (sidebar/topbar/command palette/notifications/profile/drawer), Overview, Alerts, Device, Settings; alert overlay (admin vs public); hand-built SVG charts; design system in `app/globals.css`.
- **Data plane** — Drizzle schema + migration, PostgreSQL store, telemetry worker, pure alert engine, Firebase Admin/Web SDK clients, auth (scrypt + HMAC cookie), Web Push (VAPID + service worker), 13 API routes, seed/migrate/simulate scripts.
- **Config & docs** — `.env.example`, `database.rules.json`, `firebase.json`, `README.md`, `AGENTS.md`, `docs/SPEC.md`, `docs/CONTRACTS.md`, this file, status files, checkpoints.
- **QA** — `scripts/engine-check.ts` (`npm run test:engine`, 30 checks), `scripts/interaction-check.mjs` (`npm run test:ui`, 15 demo flows), `scripts/visual-check.mjs` (`npm run test:visual`, 24 screenshots), `scripts/live-check.mjs` (`npm run test:live`, 8 live flows).

### Cross-scope edits made during the builds (logged per protocol)

- `components/providers/AlertProvider.tsx` + `components/dashboard/SettingsClient.tsx` + `lib/push-client.ts` (**experience/codex overlap**): the Settings "Browser notifications" toggle previously only flipped local UI state and did not stop notifications. It now calls `disableNotifications()` on the provider, which mutes in-tab notifications and, in live mode, removes the Web Push subscription via `removeWebPushSubscription()` (returns `{ removed: boolean }`). `enableNotifications()` unmutes and re-syncs push.
- `components/dashboard/DashboardShell.tsx` (**experience**): nav links always set an explicit `aria-label` (with active-alert count) so icon-rail (≤900px) and mobile drawer links have accessible names; sidebar "Open live view" link got an `aria-label`; palette alert results include the alert type label.
- `components/dashboard/DashboardShell.tsx` + `app/globals.css` (**experience**): ≤900px compact-rail rules hid `.nav-link__label` inside the mobile drawer too; added an override block restoring full labels, brand word, badge position, live card and note in the drawer.
- `lib/contracts.ts` (**codex**): telemetry Zod schema accepts `0`/`1` numbers for `impactDetected`, `buttonPressed`, `online`, normalized to booleans.
- `lib/fixtures.ts` (**experience**): `buildDemoNotifications()` now links to `/dashboard/alerts?focus={id}`.
- `lib/firebase/admin.ts`, `lib/server/env.ts` (**codex**): parsed service-account file loader (no `keyFilename` warning) and emulator namespace default `heartrealtime`.
- `scripts/interaction-check.mjs`, `scripts/live-check.mjs`, `package.json` (**copilot**): QA scripts + `test:live` script.

---

## Verification evidence (2026-12-19, live-wired workspace)

All run from `D:\Hamim\project\healthmonitoring` on Windows / PowerShell 5.

| Check | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | Pass (exit 0) |
| Alert engine + normalizer | `npm run test:engine` | **30/30 checks passed** |
| Production build (live env inlined) | `npm run build` | Pass; 20 routes compiled |
| RTDB rules | REST read after deploy | `/public/hamim-home/live` unauth read `200 null`; root rules previously denied all → now `database.rules.json` active |
| Migrate + seed | `npm run db:migrate`, `npm run db:seed` | Applied; device + caregiver created; 13 alerts + 505 samples seeded |
| Live UI flows | `npm run test:live` (against `:3100`) | **8 passed, 0 failed** (anon `/dashboard` → 307 `/login`; login → `/dashboard`; `/api/health` live+db+firebaseAdmin; alerts API + page; device `source:database`; settings; public page + Firebase channel; no console/page errors) |
| Worker start | `npm run worker` | Ready: DB, RTDB, device, public path, VAPID configured |
| Sim normal | `npm run sim:device -- --scenario normal --duration 5` | 4 samples written; public live projection updated (`/public/hamim-home/live`) with sanitized fields; `telemetry_samples` grew 505 → 509 |
| Sim fall | `npm run sim:device -- --scenario fall --duration 5` | Worker raised `alt-732cad52-…` critical fall, persisted to `alerts`, published sanitized `/public/hamim-home/alert` |
| Offline watchdog | stop telemetry, wait 30 s | Worker raised `alt-6e5fab5e-…` info offline alert and published it |
| Sim SOS | `npm run sim:device -- --scenario sos --duration 4` | Worker raised `alt-54d73b66-…` warning button alert; public alert published |
| Live API (cookie session) | `curl.exe` + cookie jar | `POST /api/auth/login` → 200 + `pulseguard_session`; `GET /api/auth/me` → caregiver; `GET /api/overview?range=7d` → real DB aggregates (15 at the time: 3 falls incl. live, 3 low SpO₂, 5 abnormal HR, 3 SOS, 1 offline...); `GET /api/alerts?range=7d` → persisted rows; `POST /api/test/alert {type:"button"}` → `test-…` alert, `publicPublished:true`, push `{sent:0,failed:0,skipped:false}` (no subscriptions yet); `POST /api/alerts/{id}/acknowledge` → acknowledged, `/public/hamim-home/alert` cleared to `null`; `resolve` → resolved with timestamps |
| Device PATCH | `PATCH /api/device` | Threshold change persisted, `warnings:[]`; `publicEnabled:false` wrote `/public/hamim-home/enabled=false` and `/public` node lost the alert key; restore → `enabled:true`; invalid thresholds (`hrHigh < hrLow`) → `400`; `device_events` logged `online`, `offline`, `settings`, `test` |
| Web Push config | `/api/health`, worker log | `webPush:true`, VAPID configured; dispatch path exercised with 0 subscribers (`sent:0, skipped:false`) |
| Live-generated alert cleanup | API ack + resolve | Test/fall/offline/SOS alerts acknowledged & resolved; DB left with 17 alerts: 1 active (seeded demo fall), 2 acknowledged, 14 resolved; public alert `null`; public live shows `online:false` (device idle) |

### Firmware evidence (2026-12-23)

| Check | Command | Result |
| --- | --- | --- |
| Firmware compile | `arduino-cli.exe compile --fqbn "esp32:esp32:esp32c3:CDCOnBoot=cdc" --warnings default firmware\pulseguard_esp32c3` | **exit 0**, no warnings/errors; 1,227,741 bytes (93%) program, 40,392 bytes (12%) dynamic memory |
| Firmware payload vs contract/engine | ad-hoc `npx tsx` script (temp file removed) | `telemetrySchema.safeParse` passes for synced steady, unsynced invalid-vitals and clamped-impact payloads; out-of-range `accelMagnitude:64.001` rejected; button `true` → button alert, `false` follow-up → no alert, repeat same-latch → no alert, 16 s later second press → button alert; impact 2.5 g → fall alert, 0.9 g impact-only → no fall alert |
| Engine regression | `npm run test:engine` | **30/30 checks passed** (exit 0) |
| Types | `npm run typecheck` | Pass (exit 0) |
| Docs/code hygiene | `Select-String` for `esp32_code` / `PulseGuardESP32.ino` in docs + `firmware/` | No stale path references (only historical notes in `HANDOFF.md` + checkpoint); empty `esp32_code/` removed |

### Demo-mode evidence (first pass, unchanged by live env)

Demo checks were run while `.env.local` did not exist. A fresh clone with no `.env*` still defaults to demo mode; this workspace now boots live because `.env.local` sets `NEXT_PUBLIC_DATA_MODE=live` (build-time inlined).

- `node scripts/interaction-check.mjs http://localhost:3100` → **15 passed, 0 failed** (demo mode only — assertions rely on fixture counts, so do not run it against the live-wired build).
- `node scripts/visual-check.mjs http://localhost:3100 screenshots` → 24 screenshots, no console errors/overflow (demo mode).
- Demo API smoke matrix passed (fixtures on reads, 503 on writes without DB, 400 invalid range, 401 anonymous `/api/auth/me`).

### Processes running at handoff time

- **PostgreSQL** — local cluster `.pgdata` on `127.0.0.1:5433` (not a Windows service). Start: `scripts\pg-start.cmd`; stop: `scripts\pg-stop.cmd`.
- **Next.js production server** — `npm run start -- --port 3100` (background shell `sh_28ced1cfa001vxa9pzZGPupJ5w`), serving the live-wired build.
- **Worker** — `npm run worker` (background shell `sh_28ced1cfa002RIi0KOPlqAihKd`).
- Stop a listener: `Get-NetTCPConnection -LocalPort 3100 -State Listen` → `Stop-Process -Id <pid> -Force`. Stop worker: `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'worker[/\\]index\.ts' }` → `Stop-Process`.

---

## Still not verified / open items

> **Latest firmware/hardware status (2026-12-24, supersedes item 3 and older firmware notes below):** the latest quiet-window + `.sv` build compiled cleanly but is **not flashed** (no serial port/board enumerated at handoff; the earlier bring-up build remains on the device). Once the board is connected: compile/upload with the FQBN in the checkpoint, open Serial at 115200 and expect `[sensor] MAX30100 ready (IR 11 mA, measuring 20s window)`, `[http] published #... ok` within seconds of joining Wi-Fi, `[pox]` every ~5 s, then after a quiet 20 s finger measurement `[vitals] window done` + `[http] published #... ok` with valid HR/SpO2 on OLED/dashboard. Verify SOS, impact, and unplug/replug (online:false + offline alert after 60–65 s; reconnect auto-resolves and clears public alert). If raw `[pox] hr`/`spo2` stay 0, try `POX_IR_LED_CURRENT = MAX30100_LED_CURR_24MA` and then a standalone continuous-`pox.update()` sketch; do not use `shutdown()`/`resume()`.

1. **Web Push delivery to a real subscribed browser** — VAPID keys are configured and the worker/API dispatch runs, but no browser subscription has been registered yet (0 rows in `push_subscriptions`). Next step: open the live site in a normal Chrome/Edge window, sign in, enable Browser notifications in Settings (grants permission + `syncWebPushSubscription()` POSTs to `/api/push/subscribe`), run `npm run sim:device -- --scenario fall`, and confirm the notification + click-through to `/dashboard/alerts?focus={id}`. Verify `push_subscriptions` has a row and expired endpoints (404/410) get deleted.
2. **Dashboard ack/resolve/test-alert wired in live mode** — API routes verified with curl; `AlertsClient`/`OverviewClient`/`AlertProvider` live-mode buttons were not clicked in a browser. Device drill tiles (`simulateAlert`) open the local overlay only in live mode (note in Device UI says so) rather than calling `/api/test/alert`; decide whether to wire them server-side.
3. **ESP32 firmware/hardware** — sketch is `firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino` with docs in `firmware/README.md`. It compiles cleanly against `esp32:esp32:esp32c3:CDCOnBoot=cdc` (arduino-cli exit 0) and its emitted payload was validated against `lib/contracts.ts` / `lib/alert-engine.ts`. Physical flashing, MAX30100/MPU6050 readings, OLED output, the `PulseGuard-Setup` portal on a real phone, and SOS/impact alerts through the live worker remain unverified (no board attached). Payload contract in `docs/CONTRACTS.md` §1.1; simulator is verified. RTDB rule allows unauthenticated writes to `/devices/{deviceId}/live`, so change `DEVICE_ID` from the default or add auth/App Check before sharing the project publicly. Sketch uses `setInsecure()` (prototype TLS) and is at 93% of the default 1.2 MB app partition — pick a larger app partition scheme if needed.
4. **Public link rotation** — Settings copy says "Rotate it from the device page", but no rotate action exists. Either implement or soften copy.
5. **`/public/{id}/enabled`** — written by `PATCH /api/device` but not read by the browser client; decide whether the public page should show a "sharing disabled" state or drop the flag.
6. **Offline auto-resolve vs public alert** — the worker tracks `publicAlertId` only in memory; after a worker restart a stale active public alert may persist in RTDB until ack/resolve. Also note only the latest alert is projected to `/public/{id}/alert`; multiple concurrent active alerts are only visible in the dashboard/API.
7. **Live overview range semantics** — `getLiveOverview` returns `recentAlerts`/`allAlerts` for the last 7 days regardless of `range`; confirm behavior in live mode.
8. **Retention/rollups** — Settings copy mentions 90-day raw samples + 12-month hourly rollups; no job implements this yet.
9. **Git** — workspace is still not a git repo; `.gitignore` covers `.env*`, `secrets/`, `.pgdata/`, `screenshots/`. Run `git init` + first commit before further work.
10. **Secrets hygiene** — `.env.local` and `secrets/firebase-service-account.json` hold live credentials and the legacy RTDB database secret was shared in chat. Since the database secret grants full RTDB admin via REST, rotate it in the Firebase console and update `database.rules.json` auth hardening when convenient (the app itself uses the service account, not this legacy secret).

---

## Known pitfalls

- **PowerShell 5** has no `&&`; run npm commands on separate lines. `Invoke-WebRequest` can prompt/fail in NonInteractive mode — use `Invoke-RestMethod` or `curl.exe`.
- **`NEXT_PUBLIC_*` env vars are build-time inlined.** After editing `.env.local`, restart dev or rebuild. The current build was made with `NEXT_PUBLIC_DATA_MODE=live`.
- **Local PostgreSQL cluster does not auto-start.** After a reboot run `scripts\pg-start.cmd` (port 5433) before the server/worker, otherwise DB-backed pages return 500 / worker exits on connect.
- **Next.js 16**: `params` and `cookies()` are async; route handlers use `context: { params: Promise<{ id: string }> }`. Read `node_modules/next/dist/docs/` before changing Next APIs. `next dev` rewrites the two `<!-- BEGIN:nextjs-* -->` blocks in `AGENTS.md` — keep them.
- **`web-push`** must be namespace-imported (`import * as webpush from "web-push"`) — a default import breaks the Turbopack build.
- **Standalone scripts** load `.env.local` then `.env` via `process.loadEnvFile` (`lib/server/load-env.ts`), not dotenv.
- **npm 12 blocks install scripts** for `@firebase/util`, `esbuild`, `protobufjs`; `tsx` and the build still work.
- **QA modes**: `test:ui` and `test:visual` are written for demo mode; `test:live` is for live mode. Run each against a server built for the matching `NEXT_PUBLIC_DATA_MODE`.
- **Benign console noise in live mode**: Chrome logs `Permissions policy violation: unload is not allowed in this document` from the Firebase RTDB web SDK's long-polling cleanup on navigation; `live-check.mjs` filters it. Firebase Admin logs a `fromJSON` deprecation warning from `google-auth-library` at worker/server start — harmless.
- **Demo fixtures drive UI tests:** 13 alerts in 7d / 4 in 24h, page size 8; changing fixture counts breaks `scripts/interaction-check.mjs` assertions (update both together).
- **Settings notification test** relies on granted Notification permission in the Playwright context (`context.grantPermissions(["notifications"])`).
- **Temp files** — `screenshots/_live-*.png` are generated by `live-check.mjs` (gitignored).
- **ESP32 firmware pitfalls** — install **`MPU6050` by Electronic Cats** (1.4.5) from Library Manager — that is the I2Cdevlib fork (bundles `I2Cdev`); "Jeff Rowberg / I2Cdevlib" is not a Library Manager listing, and "Adafruit MPU6050"/`MPU6050_light`/`MPU6050_tockn`/lowercase `mpu6050` are different APIs. Install `MAX30100_milan` (not the legacy `MAX30100` 1.0 library, which lacks `MAX30100_PulseOximeter.h`); `MPU6050::initialize()` returns `void` in 1.4.5; use board option `CDCOnBoot=cdc` for Serial over USB; the setup portal is served only while the AP is open, so phones must join `PulseGuard-Setup` and browse to `http://192.168.4.1/` if no captive prompt appears. Hold GPIO10 ~1.5 s at power-on to force setup; the portal keeps running while joining so failures stay retryable.

---

## Exact next commands

```powershell
# Daily live run (from repo root)
scripts\pg-start.cmd
npm run start -- --port 3100          # terminal 1
npm run worker                        # terminal 2
npm run sim:device -- --scenario normal --duration 10   # terminal 3 (or real ESP32)

# Live smoke
npm run test:live

# Firmware compile check (no hardware needed)
& "C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe" compile `
  --fqbn "esp32:esp32:esp32c3:CDCOnBoot=cdc" firmware\pulseguard_esp32c3

# Demo-mode re-verification (requires a build with NEXT_PUBLIC_DATA_MODE=demo / no .env.local)

# If PostgreSQL needs recreating from scratch
scripts\pg-stop.cmd
# remove .pgdata, then initdb/createdb as noted in .env.example, then:
npm run db:migrate
npm run db:seed
```
