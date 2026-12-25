# PulseGuard

**Realtime vitals, fall detection and caregiver alerts for an ESP32-C3 wearable.**

PulseGuard is an end-to-end health-monitoring prototype. A wearable built on an ESP32-C3 streams heart rate, SpO₂, motion and SOS-button events to Firebase Realtime Database. A long-running worker validates each snapshot, runs the alert engine, stores history in PostgreSQL, publishes a sanitized live projection and sends Web Push notifications. Family members get a public live page; caregivers get an authenticated dashboard to triage alerts, tune thresholds and review history.

`Next.js 16` · `React 19` · `PostgreSQL + Drizzle` · `Firebase Realtime Database` · `Web Push` · `ESP32-C3 (Arduino)`

> **Prototype only — not a medical device.** PulseGuard does not diagnose conditions or dispatch emergency services. In an emergency, contact local emergency services.

[![PulseGuard caregiver overview](docs/images/dashboard-overview.png)](docs/images/dashboard-overview.png)

<sub>Caregiver overview (demo-mode fixture data). Click the image to open it at full size.</sub>

## Contents

- [Why PulseGuard](#why-pulseguard)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Quick start: demo mode](#quick-start-demo-mode)
- [Live mode](#live-mode)
- [ESP32-C3 firmware](#esp32-c3-firmware)
- [Alert rules](#alert-rules)
- [Routes and API](#routes-and-api)
- [Verification](#verification)
- [Scripts](#scripts)
- [Project layout](#project-layout)
- [Security and privacy](#security-and-privacy)
- [Prototype limitations](#prototype-limitations)
- [Documentation](#documentation)

## Why PulseGuard

| Capability | What it does |
| --- | --- |
| **Public live monitor** | `/` and `/live/{publicId}` show HR, SpO₂, movement, online/offline state and sensor-validity flags. Visitors can arm a local siren and browser notifications for their own tab. The page reads only the sanitized public Firebase channel. |
| **Caregiver dashboard** | `/dashboard` provides KPIs, heart-rate history, alert mix, recent activity, alert triage with acknowledge/resolve actions, device thresholds, test drills and CSV export. Requires a signed session cookie in live mode. |
| **Alert engine** | Pure, tested rules for fall/impact, sustained abnormal heart rate, low SpO₂, SOS button edge and an offline watchdog, with duplicate-sequence suppression, cooldowns and reconnect handling. |
| **Live data plane** | Firebase RTDB ingestion → validation with Zod → alert evaluation → batched PostgreSQL writes → sanitized public projections → optional Web Push. |
| **ESP32-C3 firmware** | Shared-I2C MAX30100 + MPU6050 + SSD1306 OLED + SOS button, a 20-second median vitals window, a self-hosted Wi-Fi setup portal and NVS-stored credentials. |

## Screenshots

All UI screenshots in this gallery are from **demo mode**, which uses realistic fixture data and browser-simulated vitals. No credentials are required to reproduce them.

<table>
  <tr>
    <td width="33%">
      <a href="docs/images/public-live.png"><img src="docs/images/public-live.png" alt="Public live monitor page" /></a><br />
      <sub><b>Public live monitor</b> — live HR, SpO₂, movement state and emergency-readiness controls.</sub>
    </td>
    <td width="33%">
      <a href="docs/images/alert-history.png"><img src="docs/images/alert-history.png" alt="Caregiver alert history and triage table" /></a><br />
      <sub><b>Alert history</b> — status tabs, search, type filters and acknowledge/resolve actions.</sub>
    </td>
    <td width="33%">
      <a href="docs/images/device-settings.png"><img src="docs/images/device-settings.png" alt="Device settings and alert thresholds" /></a><br />
      <sub><b>Device &amp; thresholds</b> — sharing toggle, sensor status, alert thresholds and test drills.</sub>
    </td>
  </tr>
</table>

## Architecture

![PulseGuard system architecture](docs/images/architecture.svg)

**One long-running worker turns private wearable telemetry into PostgreSQL history and a sanitized public channel.**

1. **Ingest** — the ESP32-C3 (or `npm run sim:device`) `PUT`s a complete snapshot to the private RTDB node `/devices/{deviceId}/live`. Raw telemetry is not readable by browsers.
2. **Process** — the worker listens through the Firebase Admin SDK, validates every payload with `normalizeTelemetry()` in `lib/contracts.ts` and evaluates it with the pure alert engine (`lib/alert-engine.ts`). Invalid payloads are rejected as a whole; nothing reaches the database.
3. **Persist** — telemetry samples are batched into `telemetry_samples`; alerts go to `alerts`; device lifecycle and settings changes go to `device_events`.
4. **Publish** — the worker writes only `sanitizePublicLive()` output to `/public/{publicId}/live` and `sanitizePublicAlert()` output to `/public/{publicId}/alert`. The public projection never contains raw samples, thresholds, gyro values, alert history or notes beyond the single active alert.
5. **Notify** — new alerts are sent as Web Push messages (VAPID) to subscribed caregiver browsers when push is configured.
6. **Serve** — the Next.js app serves the public page (which subscribes to `/public/{publicId}/*` using the Firebase Web SDK) and the caregiver dashboard (which authenticates with an HMAC-signed session cookie and queries PostgreSQL through `/api/*`).

The worker also runs an offline watchdog: if no telemetry arrives for `offline_after_seconds` (default **60 s**), it publishes `online: false` and raises an `offline` alert. The alert auto-resolves and the public channel returns to online on the next valid snapshot.

> **Deployment note:** the worker and PostgreSQL must run as long-lived processes on an always-on machine or server. Deploying only the Next.js frontend does not run the worker or database, so the public channel would stay stale/offline.

## Quick start: demo mode

Demo mode is the default and needs **no `.env` file, database, Firebase project or VAPID keys**.

**Prerequisites:** Node.js **20.9+** and npm.

```powershell
npm install
npm run dev
```

Open <http://localhost:3000>.

In demo mode:

- Login accepts any non-empty email and password.
- Dashboard data, alerts and vitals simulation run from fixtures in the browser.
- Writes such as acknowledge/resolve and threshold changes stay local to the tab.
- The public page uses simulated vitals and requires no backend.

To run a production-style build locally:

```powershell
npm run build
npm run start -- --port 3100
```

For demo-mode browser QA, see [Verification](#verification).

## Live mode

Live mode wires the Next.js app to PostgreSQL, Firebase RTDB and the telemetry worker.

### Prerequisites

- PostgreSQL (tested with PostgreSQL 18; the workspace helper scripts start a project-local cluster on port 5433).
- A Firebase project with Realtime Database enabled and a service account for the Admin SDK.
- A Firebase Web App configuration for the browser SDK.
- Optional: VAPID keys for Web Push.

### 1. Configure `.env.local`

Copy the template and edit it locally. Never commit `.env.local`, service-account JSON or private keys.

```powershell
Copy-Item .env.example .env.local
```

Minimum live configuration:

| Area | Variables |
| --- | --- |
| App / device | `NEXT_PUBLIC_DATA_MODE=live`, `DEVICE_ID`, `DEVICE_PUBLIC_ID`, `NEXT_PUBLIC_DEVICE_PUBLIC_ID`, `DEVICE_NAME`, `PATIENT_NAME` |
| PostgreSQL | `DATABASE_URL` |
| Auth / seed | `AUTH_SECRET` (long random value), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` |
| Firebase Web SDK | `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_DATABASE_URL`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` |
| Firebase Admin | `FIREBASE_DATABASE_URL`, plus one of `FIREBASE_SERVICE_ACCOUNT_PATH`, `FIREBASE_SERVICE_ACCOUNT_JSON` or `GOOGLE_APPLICATION_CREDENTIALS` |
| Web Push (optional) | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| Worker tuning | `OFFLINE_AFTER_SECONDS=60`, `TELEMETRY_BATCH_MS=2000` |

`DEVICE_PUBLIC_ID` and `NEXT_PUBLIC_DEVICE_PUBLIC_ID` must match. **`NEXT_PUBLIC_*` values are inlined at build time — rebuild after changing them.** See [`.env.example`](.env.example) for every variable and optional emulator settings.

### 2. Initialize PostgreSQL

Create a database and point `DATABASE_URL` at it, then apply migrations and seed the device and caregiver account:

```powershell
npm run db:migrate
npm run db:seed
```

Set `SEED_DEMO_HISTORY=1` before seeding to add 13 fixture alerts and 7 days of 20-minute sample history. Re-running the seed without that flag is safe and skips existing rows — **but `SEED_DEMO_HISTORY=1` is destructive**: it deletes existing alerts and telemetry samples for the device before inserting fixture data. Never enable it against a database whose history you want to keep.

On Windows, the repository includes a helper for a dedicated local cluster in `.pgdata` on port 5433 (not a Windows service):

```powershell
scripts\pg-start.cmd
scripts\pg-stop.cmd
```

### 3. Configure Firebase RTDB

Deploy [`database.rules.json`](database.rules.json) to the Firebase project. The rules are intentionally small:

- Unauthenticated **write** only to `/devices/{deviceId}/live`.
- Public **read** from `/public/{publicId}`.
- All other reads and writes denied.

The worker uses Admin SDK credentials (which bypass rules) to read the private device node and publish the sanitized projections. For local development, `FIREBASE_DATABASE_EMULATOR_HOST` is supported; see [`.env.example`](.env.example).

### 4. Build and start the app

```powershell
npm run build
npm run start -- --port 3100
```

- App: <http://localhost:3100>
- Public live page: <http://localhost:3100/live/{publicId}>
- Caregiver login: <http://localhost:3100/login>
- Health check: <http://localhost:3100/api/health>

In live mode with a database, `/dashboard/*` redirects to `/login` without a valid session, and admin API routes return `401`. Without `DATABASE_URL`, live mode falls back to demo fixtures so the UI can still be evaluated.

### 5. Start the telemetry worker

Run the worker in a separate long-lived terminal or process manager:

```powershell
npm run worker
```

Startup logs show the database (password masked), RTDB URL, device/public paths and whether VAPID is configured. On startup the RTDB listener immediately receives the cached node; if that snapshot is stale or has no device timestamp, the worker treats the device as offline, publishes `online: false` and reconciles open offline alerts from PostgreSQL instead of creating duplicates.

### 6. Exercise the pipeline without hardware

The simulator writes synthetic telemetry to the configured private device node:

```powershell
npm run sim:device -- --scenario normal
npm run sim:device -- --scenario fall
npm run sim:device -- --scenario sos
npm run sim:device -- --scenario tachy
npm run sim:device -- --scenario hypoxia
```

Watch the worker log for persisted samples and alerts, then check the public page, dashboard, and `/public/{publicId}/live|alert` in the RTDB console.

### 7. Enable Web Push (optional)

```powershell
npx web-push generate-vapid-keys
```

Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, rebuild the app, then enable browser notifications from **Settings** in the caregiver dashboard. Push is skipped cleanly when keys are missing. The service worker lives at `public/sw.js`.

## ESP32-C3 firmware

Sketch: [`firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino`](firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino)  
Full wiring, library versions, flashing, portal behavior and serial diagnostics: [`firmware/README.md`](firmware/README.md)

**Hardware:** ESP32-C3 SuperMini, MAX30100 pulse oximeter, MPU6050 accelerometer/gyro, SSD1306 0.96" OLED, active-low SOS button.

![PulseGuard ESP32-C3 hardware prototype on a breadboard](docs/images/hardware-prototype.jpeg)

<sub>Breadboard prototype: ESP32-C3 SuperMini, MAX30100 pulse oximeter, MPU6050 accelerometer/gyro, SSD1306 OLED and GPIO10 SOS pushbutton.</sub>

| Signal | ESP32-C3 pin | Notes |
| --- | --- | --- |
| I2C SDA | GPIO9 | Shared bus: SSD1306 (`0x3C`), MAX30100 (`0x57`), MPU6050 (`0x68`; `0x70` clones accepted) |
| I2C SCL | GPIO8 | 100 kHz bus clock with 50 ms timeout; sensors are **3.3 V only** |
| SOS button | GPIO10 | Other side to GND; internal pull-up, pressed = LOW; also hold-at-boot for setup portal |
| Power | 3V3 / GND | Common ground for all modules |

**Firmware behavior:**

- **20 s measurement window** — ignores the first 5 s warm-up, samples HR/SpO₂ at 1 Hz, takes the per-metric median, and requires at least 5 valid samples. Invalid metrics are sent as `0` with `heartRateValid: false` / `spo2Valid: false`.
- **Publishing** — one snapshot per completed window, plus immediate snapshots when coming online, on an SOS press edge/release and on an impact. Uploads happen between windows so TLS never drains the MAX30100 FIFO.
- **Time** — every PUT includes `"updatedAt": { ".sv": "timestamp" }`; RTDB resolves it to server epoch milliseconds.
- **Wi-Fi setup portal** — self-hosted hotspot `PulseGuard-Setup` (password `pulseguard123`) at <http://192.168.4.1> when no credentials are saved, when the saved network cannot be joined, or when GPIO10 is held for ~1.5 s at boot. Credentials are stored in ESP32 NVS; no Wi-Fi secrets live in this repository.
- **Transport** — direct HTTPS `PUT` to `/devices/{deviceId}/live.json`; `PG_DEVICE_ID` in the sketch must match the backend `DEVICE_ID`.
- **Offline timeout** — 60 s (three 20 s windows) allows one late or failed upload before the watchdog alerts.

The reference sketch uses the MAX30100_milan, Electronic Cats MPU6050 and Adafruit SSD1306 libraries on ESP32 Arduino core 3.3.12. In the current prototype build, verbose serial diagnostics (`R:` raw pulse-oximeter samples and `[mpu]` lines) remain enabled for bring-up; trim them for production.

## Alert rules

Implemented in [`lib/alert-engine.ts`](lib/alert-engine.ts) as pure functions and covered by `npm run test:engine`.

| Type | Trigger | Severity |
| --- | --- | --- |
| `fall` | `impactDetected` from firmware, or `accelMagnitude ≥ fallImpactG` with `movementState = impact` or `gyroMagnitude ≥ 90 °/s` | critical |
| `abnormal_hr` | Valid HR `< hrLow` or `> hrHigh` continuously for `sustainedSeconds` | warning (critical at HR ≥ 150 or ≤ 40) |
| `low_spo2` | Valid SpO₂ `< spo2Low` continuously for `sustainedSeconds` | warning (critical below 88%) |
| `button` | Rising edge of `buttonPressed`, or a higher `buttonPressCount` | warning |
| `offline` | No telemetry for `offlineAfterSeconds`, measured from worker receive time (default 60 s) | info |

**Defaults:** HR 50–120 bpm, SpO₂ low 92%, fall impact 2.2 g, sustain 10 s, cooldown 15 s, offline 60 s. All thresholds except offline are editable per device from the dashboard.

- `cooldownSeconds` suppresses repeated triggers of the same type; duplicate consecutive `seq` values are ignored.
- With the 20 s firmware cadence, sustained HR/SpO₂ checks advance once per received snapshot, so they fire on the first out-of-range snapshot at or after 20 s rather than after 10 s.
- The offline alert auto-resolves on the next valid telemetry snapshot.
- **Lifecycle:** `active` → `acknowledged` → `resolved`. Resolved alerts are immutable. Acknowledging or resolving clears `/public/{publicId}/alert` if it still points to that alert; public visitors can only silence their own tab.

## Routes and API

### Pages

| Route | Purpose |
| --- | --- |
| `/` | Public live monitor |
| `/live/{publicId}` | Deep-linkable public live monitor |
| `/login` | Caregiver sign-in |
| `/dashboard` | Health overview: KPIs, HR chart, alert mix, recent alerts, activity |
| `/dashboard/alerts` | Alert history, filters, detail dialog, acknowledge/resolve |
| `/dashboard/device` | Device status, public sharing, thresholds, test drills |
| `/dashboard/settings` | Emergency delivery, browser notifications, profile and privacy |

### HTTP API

All handlers are dynamic route handlers under `app/api/`. Full request/response schemas and auth details are in [`docs/CONTRACTS.md`](docs/CONTRACTS.md).

| Endpoint | Methods | Guard (live + DB) | Purpose |
| --- | --- | --- | --- |
| `/api/health` | `GET` | none | Runtime mode and service readiness (`database`, `firebaseAdmin`, `webPush`) |
| `/api/overview` | `GET` | caregiver session | Dashboard aggregates, alert mix, series and activity (`?range=24h\|7d`) |
| `/api/alerts` | `GET` | caregiver session | Alert history (`?range=&status=&type=`) |
| `/api/alerts/{id}/acknowledge` | `POST` | caregiver session | Acknowledge an alert; clears matching public alert |
| `/api/alerts/{id}/resolve` | `POST` | caregiver session | Resolve an alert; clears matching public alert |
| `/api/device` | `GET`, `PATCH` | caregiver session | Read/update name, patient, sharing flag and thresholds |
| `/api/auth/login` | `POST` | none | Create HMAC-signed session cookie |
| `/api/auth/logout` | `POST` | none | Clear session cookie |
| `/api/auth/me` | `GET` | session | Read current caregiver session |
| `/api/push/subscribe` | `GET`, `POST`, `DELETE` | `GET` none; writes caregiver session | Manage browser push subscriptions |
| `/api/test/alert` | `POST` | caregiver session | Persist, publish and push a test alert (`fall`, `abnormal_hr`, `low_spo2`, `button`) |

## Verification

Run the fast checks from the repository root:

```powershell
npm run typecheck
npm run test:engine
npm run build
```

`test:engine` is the executable specification for the alert engine and telemetry normalizer (30 checks, no credentials or services required).

Browser and live checks need a running server. Start a **demo-mode** production server on port 3100 for the first two, and a **live-mode** server plus worker/PostgreSQL/Firebase for `test:live`:

```powershell
# Terminal 1 — demo-mode server
npm run build
npm run start -- --port 3100

# Terminal 2 — demo-mode browser checks
node scripts/interaction-check.mjs http://localhost:3100
node scripts/visual-check.mjs http://localhost:3100 screenshots

# Live-mode smoke test (login, DB-backed dashboard, public Firebase channel)
node scripts/live-check.mjs http://localhost:3100
```

The scripts are also available as `npm run test:ui`, `npm run test:visual` and `npm run test:live`. Each accepts an optional base URL argument (for example `node scripts/interaction-check.mjs http://localhost:3100`); `live-check.mjs` additionally accepts caregiver email and password as arguments 3 and 4, and falls back to `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Set `CHROME_PATH` if Chrome/Edge is not discovered automatically.

Current workspace status, verification evidence and open hardware items are tracked in [`docs/HANDOFF.md`](docs/HANDOFF.md).

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server (`-- --port 3100` to change port) |
| `npm run build` / `npm run start` | Production build / serve |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run worker` | Start the telemetry worker |
| `npm run test:engine` | Alert engine + telemetry normalizer checks |
| `npm run test:ui` | Playwright demo-mode interaction check |
| `npm run test:visual` | Demo-mode screenshots + overflow/console checks (6 routes × 4 breakpoints) |
| `npm run test:live` | Live-mode Playwright smoke test |
| `npm run sim:device -- --scenario <name>` | Write synthetic telemetry (`normal`, `fall`, `sos`, `tachy`, `hypoxia`) |
| `npm run db:generate` | Generate Drizzle SQL migrations after editing `db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Seed device + caregiver account and optional demo history |
| `scripts\pg-start.cmd` / `scripts\pg-stop.cmd` | Start/stop the local PostgreSQL cluster in `.pgdata` (port 5433) |

## Project layout

```text
app/
  page.tsx                    Public live monitor (/)
  live/[publicId]/page.tsx    Deep-linkable public live page
  login/page.tsx              Caregiver sign-in
  dashboard/                  Dynamic caregiver dashboard pages
  api/                        Route handlers: health, overview, alerts, device, auth, push, test/alert
  globals.css                 Design tokens, layout, responsive and reduced-motion rules
components/
  providers/AlertProvider     App-wide alerts, siren, notifications, demo simulation and live channel
  dashboard/                  Shell, overview, alerts table, device/settings clients, activity
  live/PublicLiveClient       Public monitor states: loading, offline, invalid, live
  alerts/AlertOverlay         Emergency dialog (admin vs public variants)
  charts/                     Hand-built SVG bars, donut and sparkline
  ui/                         BrandMark, Avatar, StatusPill, ToastRegion
lib/
  contracts.ts                Zod schemas, telemetry normalizer, public sanitizers, API payloads
  alert-engine.ts             Pure alert engine
  types.ts                    Shared frontend/API types
  fixtures.ts                 Demo fixtures and alert metadata
  auth.ts                     scrypt password hashing + HMAC session cookie
  firebase/                   Browser public-only RTDB client; Admin SDK server/worker client
  server/                     Env loader, HTTP guards, Drizzle store, Web Push
  sound.ts, format.ts, data-mode.ts, push-client.ts
db/
  schema.ts                   Drizzle tables: devices, telemetry_samples, alerts, device_events, push_subscriptions, admin_users
  migrations/                 Generated SQL migrations
  index.ts                    Lazy pg pool + Drizzle client (hasDatabase())
worker/index.ts               Telemetry worker: serialized queue, batching, alert engine, public publish, push, watchdog
firmware/                     ESP32-C3 Arduino sketch + hardware guide
scripts/                      Migrate, seed, simulator, QA checks, local PostgreSQL helpers
public/sw.js                  Service worker for Web Push and notification clicks
docs/                         Spec, contracts, handoff, status, checkpoints and README images
```

## Security and privacy

- **Public data is sanitized by construction.** The browser reads only `/public/{publicId}/live` and `/public/{publicId}/alert`. `sanitizePublicLive()` omits gyro, raw samples, thresholds and device internals; the public channel never exposes alert history.
- **Private telemetry stays private.** `/devices/{deviceId}/live` is write-only for devices; all reads go through Firebase Admin credentials in the worker.
- **Caregiver access is server-enforced.** In live mode with a database, dashboard pages check the session server-side and admin API routes are guarded. Passwords are stored as `scrypt` hashes; the session cookie is `HttpOnly`, `SameSite=Lax` and signed with HMAC-SHA256.
- **Secrets stay out of the repo.** `.env*` (except `.env.example`), `secrets/`, `*.pem`, `*.key`, `.pgdata/` and `screenshots/` are gitignored. Never commit `.env.local` or service-account JSON.
- **Alert semantics are explicit.** Admin acknowledge/resolve clears the public alert; the public overlay only silences audio locally. Audio must be unlocked by a user gesture, and `prefers-reduced-motion` is respected.

**Before any real deployment:** the firmware currently uses `WiFiClientSecure::setInsecure()` and writes to an unauthenticated device node, and demo mode intentionally accepts any credentials. For production, pin the RTDB TLS certificate, add device authentication or Firebase App Check, put the app behind HTTPS, rotate `AUTH_SECRET`, and restrict access to the caregiver dashboard.

## Prototype limitations

- **Not a medical device.** Readings and alerts are for prototyping only and have not been validated clinically.
- **Single patient / single device assumption.** The UI and seed model one monitored person and one primary device.
- **Heuristic fall detection.** Impact detection uses accelerometer/gyro thresholds and a latched peak; it is not a full free-fall-to-stillness state machine.
- **No data-retention jobs.** Automated retention, rollups and archival are not implemented.
- **Sharing and link controls are limited.** A public-sharing toggle exists per device, but rotating the public link or disabling sharing globally is not implemented.
- **Provisioning.** The worker, PostgreSQL and Next.js server are separate processes; there is no bundled process manager, Windows service or container setup yet.
- **Hardware validation.** Web Push delivery and pulse-oximeter signal quality still need real-device verification on the target board and finger placement.

## Documentation

- [`docs/SPEC.md`](docs/SPEC.md) — product behavior, alert rules, pages and design system
- [`docs/CONTRACTS.md`](docs/CONTRACTS.md) — RTDB layout, API shapes, database schema and environment contract
- [`docs/HANDOFF.md`](docs/HANDOFF.md) — current workspace status, verification evidence and open items
- [`firmware/README.md`](firmware/README.md) — wiring, Arduino toolchain, setup portal, payloads and troubleshooting
- [`database.rules.json`](database.rules.json) — Firebase Realtime Database security rules
- [`.env.example`](.env.example) — complete live-mode environment template
- [`AGENTS.md`](AGENTS.md) — repository ownership and multi-agent continuity protocol
