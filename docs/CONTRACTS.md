# PulseGuard — Contracts

Single source of truth for every boundary between the ESP32 firmware, the RTDB, the worker, the Next.js API, PostgreSQL and the browser. **If you change a shape here, change the code, `lib/types.ts`, `lib/contracts.ts` and this file together.**

---

## 1. Realtime Database layout

Project: `heartrealtime-default` · URL `https://heartrealtime-default-rtdb.firebaseio.com/` · rules in `database.rules.json`.

```
/devices/{deviceId}/live          ← ESP32 writes (private; read only via Admin SDK/worker)
/public/{publicId}/live           ← worker writes sanitized live projection (public read)
/public/{publicId}/alert          ← worker/API writes active sanitized alert, or null (public read)
/public/{publicId}/enabled        ← API writes boolean when sharing is toggled (reserved for clients)
```

Defaults: `deviceId = esp32-living-room`, `publicId = hamim-home`.

### Rules

- `/devices/{deviceId}/live`: `.read: false`, `.write: true` (no auth on the device; restrict by RTDB secret/App Check before exposing the device ID publicly). `.validate` requires `heartRate` or `hr` plus `spo2`.
- `/public/{publicId}`: `.read: true`, `.write: false` (only Admin SDK bypasses rules).
- Everything else: read/write denied.

### 1.1 Device telemetry — `PUT /devices/{deviceId}/live`

The ESP32 writes the **whole snapshot object** (replace, not merge). Reference firmware publishes one snapshot per quiet ~20 s measurement window (5 s warm-up + 15 s of 1 Hz samples, median of valid samples) plus immediate snapshots when it comes online, on an SOS press edge/release and on an impact; the simulator can write at any cadence. Each HTTP/TLS publish resets the measurement window so the 160 ms MAX30100 FIFO is not drained during blocking network I/O. Both camelCase names and the `snake_case`/short aliases from early firmware are accepted; `normalizeTelemetry()` in `lib/contracts.ts` is the validator/normalizer (Zod, unknown fields stripped, out-of-range fields reject the whole payload).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `heartRate` (alias `hr`) | number 0–300 | one of the two | bpm. Rounded by normalizer. |
| `spo2` | number 0–100 | yes (rule) | %. Rounded. |
| `heartRateValid` (alias `hrValid`) | boolean | no | Default: `30 ≤ hr ≤ 220`. |
| `spo2Valid` | boolean | no | Default: `50 ≤ spo2 ≤ 100`. Invalid → UI shows `—`, engine never fires HR/SpO₂ alerts. |
| `accelMagnitude` | number 0–64 | no | g. Used for movement state + fall heuristic. |
| `gyroMagnitude` | number 0–8000 | no | °/s. `≥ 90` counts as an impact pattern with accel ≥ threshold. |
| `movementState` (alias `movement`) | `"steady" \| "motion" \| "impact"` | no | Default derived from accel: `≥ 2.2` impact, `> 0.25` motion, else steady. |
| `impactDetected` | boolean \| 0 \| 1 | no | Firmware flag; directly raises `fall`. |
| `impactG` | number 0–64 | no | Defaults to `accelMagnitude`. |
| `buttonPressed` | boolean \| 0 \| 1 | no | Used for rising-edge detection when `buttonPressCount` is absent. |
| `buttonPressCount` | int ≥ 0 | no | Preferred for SOS: a new higher count raises `button`. |
| `seq` | int ≥ 0 | no | Duplicate consecutive `seq` values are ignored by the engine. |
| `online` | boolean \| 0 \| 1 | no | Default `true`. `false`/`0` persists/publishes but skips alert raising. |
| `updatedAt` / `updated_at` / `recordedAt` | number (s or ms) or ISO string | no | Values `< 1e11` are treated as Unix seconds. Worker stamps receive time as `now` for DB samples, public `updatedAt` and offline detection; device `updatedAt` is informational only. Reference firmware sends Firebase's server-value placeholder `{".sv":"timestamp"}` in the PUT body, which RTDB resolves to epoch milliseconds before the worker sees it (verified via REST + Admin SDK). |

Example payload written by the ESP32 and by `npm run sim:device`:

```json
{
  "heartRate": 78,
  "spo2": 97,
  "heartRateValid": true,
  "spo2Valid": true,
  "accelMagnitude": 0.08,
  "gyroMagnitude": 1.4,
  "movementState": "steady",
  "impactDetected": false,
  "buttonPressed": false,
  "buttonPressCount": 0,
  "seq": 41,
  "online": true,
  "updatedAt": 1797690000000
}
```

A fall snapshot sets `accelMagnitude: 3.1, gyroMagnitude: 220, movementState: "impact", impactDetected: true, impactG: 3.1`. A press sets `buttonPressCount` to the next integer and/or `buttonPressed: true` for one snapshot.

> **Worker restart / cached RTDB node:** RTDB `value` listeners fire immediately with the currently stored node. The worker accepts this initial snapshot as telemetry only when the device's resolved `updatedAt` is present and no older than the device's `offline_after_seconds`. A stale or timestamp-less cached node is **not** inserted into `telemetry_samples` and does not raise HR/SpO2/fall/button alerts; the worker immediately publishes an `online:false` public live snapshot from the last known values and reconciles any open offline alert (`active`/`acknowledged`) from PostgreSQL instead of creating a duplicate. If no offline alert is open, the watchdog raises one on its next tick.

> Reference firmware (`firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino`, docs in `firmware/README.md`) intentionally emits two omissions: it never sends `buttonPressCount` (it pulses `buttonPressed` `true` → waits for 2xx → sends `false`, so a reboot-reset counter cannot create phantom SOS alerts) and sends `impactDetected: false` with no `impactG` (falls are derived from the latched peak `accelMagnitude` + `movementState: "impact"`/`gyroMagnitude ≥ 90`). Raw firmware PUTs carry `"updatedAt":{".sv":"timestamp"}` so no NTP sync is required; invalid vitals (or fewer than 5 valid samples in a measurement window) are sent as `0` with `*Valid: false`. The worker consumes the resolved numeric timestamp. `seq` increments on every publish attempt (including retries).

### 1.2 Public live projection — `/public/{publicId}/live`

Written by the worker via `sanitizePublicLive(snapshot)` (also `publicLiveSchema`). **Only these fields may ever appear** — raw samples, thresholds, gyro, alert history and notes must not.

```json
{
  "heartRate": 78,
  "spo2": 97,
  "heartRateValid": true,
  "spo2Valid": true,
  "movementState": "steady",
  "accelMagnitude": 0.08,
  "online": true,
  "updatedAt": 1797690000000
}
```

- Published at most every 750 ms from the worker; forced on alert and on offline watchdog.
- While offline, the last known vitals are retained with `online: false` and a fresh `updatedAt`. This includes worker startup with a stale cached device node.
- When `devices.public_enabled = false` the worker stops publishing; the device PATCH API clears `/alert`.

### 1.3 Public alert projection — `/public/{publicId}/alert`

Written by the worker on alert and by `/api/test/alert`; cleared to `null` when the caregiver acknowledges/resolves (only if the stored `id` matches) or when an offline alert auto-resolves. Shape = `sanitizePublicAlert(alert)`:

```json
{
  "id": "alt-…",
  "type": "fall",
  "status": "active",
  "severity": "critical",
  "triggeredAt": 1797690000000,
  "acknowledgedAt": null,
  "resolvedAt": null,
  "heartRate": 112,
  "spo2": 94,
  "impactG": 3.1,
  "summary": "Impact 3.1 g · fall pattern",
  "note": "Impact above the 2.2 g limit with a fall motion pattern detected by the MPU6050…",
  "deviceName": "Living Room ESP32",
  "patientName": "Hamim",
  "patientInitials": "HM"
}
```

The browser (`lib/firebase/client.ts`) only reads `/public/{publicId}/live` and `/public/{publicId}/alert`; it raises the overlay only for `status === "active"`.

### 1.4 Public channel enable flag — `/public/{publicId}/enabled`

Boolean written by `PATCH /api/device` via `setPublicChannelEnabled(publicId, enabled)`. Consumers should treat `false` as "sharing disabled" (the worker already gates publishing on the DB flag).

---

## 2. Alert engine contract (`lib/alert-engine.ts`)

Pure functions: `createEngineState()`, `evaluateTelemetry(state, input)`, `evaluateOffline(state, nowMs, offlineAfterSeconds, device, makeId)`.

- `evaluateTelemetry` input: `{ telemetry: NormalizedTelemetry, nowMs, thresholds, device: { name, patientName, patientInitials }, makeId? }`; returns `{ alerts: EngineAlertDraft[], state, reconnected }`.
- `EngineAlertDraft`: `{ id, type, severity, triggeredAt, heartRate, spo2, impactG, summary, note, context }`.
- Rules & severity thresholds: see `docs/SPEC.md` §3 (fall critical; `abnormal_hr` warning, critical at HR ≥ 150 or ≤ 40; `low_spo2` warning, critical below 88%; `button` warning; `offline` info).
- Defaults: `hrLow 50`, `hrHigh 120`, `spo2Low 92`, `fallImpactG 2.2`, `sustainedSeconds 10`, `cooldownSeconds 15`; watchdog default `OFFLINE_AFTER_SECONDS=60` (floor 5 s in worker). The watchdog measures worker receive time (`lastTelemetryAt = nowMs`), not device `updatedAt`. 60 s gives three 20 s upload windows of margin for one failed/late publish. Sustained HR/SpO₂ checks advance per received snapshot, so with the 20 s firmware cadence a sustained alert fires on the first snapshot at/after 20 s from the first out-of-range snapshot (not 10 s).
- Alert IDs generated by the worker: `alt-${randomUUID()}`; test alerts: `test-${randomUUID()}`.
- `npm run test:engine` is the executable specification (30 checks).

---

## 3. HTTP API

All routes are `dynamic = "force-dynamic"`. Base URL same origin. JSON in/out. Errors are `{ "error": string, "details"?: unknown }` with an HTTP status. The frontend wrappers live in `lib/types.ts` + `components/providers/AlertProvider.tsx`.

### Auth & guards

- Session cookie: `pulseguard_session` = `base64url(payload).HMAC-SHA256(payload, AUTH_SECRET)`, payload `{ sub, email, name, role, exp }`, 7-day TTL, `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- `guardLiveAdmin()`: when `NEXT_PUBLIC_DATA_MODE=live` **and** `DATABASE_URL` is set, all admin endpoints below require the session or return `401 { "error": "Sign in as a caregiver to continue." }`. In demo mode (or live mode without a DB) they stay open.
- `/dashboard/*` performs the same check server-side and redirects to `/login` when missing.

| Method | Path | Guard | Request | Success response |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | none | — | `{ ok: true, mode: "demo"\|"live", deviceId, publicId, database: boolean, firebaseAdmin: boolean, webPush: boolean, time: ISO }` |
| GET | `/api/overview?range=24h\|7d` | live admin | `range` default `7d`; invalid → `400` | `OverviewData` (below). Fixtures when no DB. |
| GET | `/api/alerts?range=24h\|7d&status=&type=` | live admin | `status ∈ active\|acknowledged\|resolved`, `type ∈ fall\|abnormal_hr\|low_spo2\|button\|offline`; invalid → `400` | `{ range, alerts: AlertRecord[] }` (newest first, up to 500, window-filtered) |
| POST | `/api/alerts/{id}/acknowledge` | live admin | no body | `{ alert: AlertRecord }` with `status: "acknowledged"`, `acknowledgedAt` set. `404` unknown id. Idempotent; resolved alerts stay resolved. Clears public alert if id matches. `503` without DB ("Alerts stay local in demo mode.") |
| POST | `/api/alerts/{id}/resolve` | live admin | no body | `{ alert: AlertRecord }` with `status: "resolved"`, `resolvedAt` (+ `acknowledgedAt` if unset). `404`/`503` as above. |
| GET | `/api/device` | live admin | — | `{ device: DeviceSettings, source: "fixture"\|"database" }` |
| PATCH | `/api/device` | live admin | `{ publicEnabled?, thresholds?, name?, patientName? }` (Zod `devicePatchSchema`: at least one field; thresholds all six fields: `hrLow 30–100 int`, `hrHigh 80–220 int`, `spo2Low 70–100 int`, `fallImpactG 0.8–8`, `sustainedSeconds 1–60 int`, `cooldownSeconds 0–300 int`; `hrHigh ≥ hrLow + 10`) | `{ device: DeviceSettings, warnings: string[] }`. `400` invalid, `503` without DB. Logs a `settings` device event; syncs `/public/{id}/enabled` and clears `/alert` on disable when Firebase Admin is configured. |
| POST | `/api/auth/login` | none | `{ email, password }` | `{ user: { name, role, email } }` + `Set-Cookie`. `400` invalid body, `401 "Incorrect email or password."`, `503` without DB. First-run bootstrap: if `admin_users` is empty and credentials match `ADMIN_EMAIL`/`ADMIN_PASSWORD`, creates the account. |
| POST | `/api/auth/logout` | none | — | `{ ok: true }` + cleared cookie |
| GET | `/api/auth/me` | session | — | `{ user: { id, name, role, email } }` or `401 "Not signed in."` |
| GET | `/api/push/subscribe` | none | — | `{ configured: boolean, publicKey: string\|null, database: boolean }` |
| POST | `/api/push/subscribe` | live admin | `{ endpoint: url, keys: { p256dh, auth }, label? }` | `{ ok: true }` (upsert by endpoint). `400` invalid, `503` without DB. |
| DELETE | `/api/push/subscribe` | live admin | `{ endpoint: url }` | `{ ok: true }`. `400`/`503`. |
| POST | `/api/test/alert` | live admin | `{ type: "fall"\|"abnormal_hr"\|"low_spo2"\|"button" }` (empty body → `button`; `offline` rejected `400`) | `{ alert: AlertRecord, publicPublished: boolean, push: { sent, failed, skipped, reason? } }`. `503` without DB. Persists, publishes to `/public/{id}/alert` when sharing on + Admin creds, sends Web Push. |

### `OverviewData` (`lib/types.ts`)

```ts
{
  range: "24h" | "7d";
  heartRateSeries: { label, fullLabel, average, resting, samples }[]; // 6 (24h, 4h buckets) or 7 (7d, daily) points
  alertMix: { type: AlertType, label, count, color }[];               // fall, low_spo2, abnormal_hr, button
  totalAlertsInRange: number;
  alertsToday: number;           // last 24h
  alertsTodayDelta: number;      // vs previous 24h
  activeNow: number;             // active alerts in the last 7 days
  spo2Series: number[];          // 12 sparkline points
  movementSeries: number[];      // 12 sparkline points
  recentAlerts: AlertRecord[];   // latest 5 within 7 days
  allAlerts: AlertRecord[];      // last 7 days, newest first
  activity: ActivityItem[];      // alerts + device events, latest 8
  device: DeviceSettings;
}
```

### Shared JSON records

`AlertRecord` (`lib/types.ts`): `{ id, type, status, severity, triggeredAt: ms, acknowledgedAt?: ms|null, resolvedAt?: ms|null, heartRate, spo2, impactG?: number|null, note, summary, deviceName, patientName, patientInitials }`.

`DeviceSettings`: `{ deviceId, publicId, name, patientName, patientInitials, timezone, publicEnabled, thresholds: { hrLow, hrHigh, spo2Low, fallImpactG, sustainedSeconds, cooldownSeconds } }`.

`LiveSnapshot`: `{ heartRate, spo2, heartRateValid, spo2Valid, movementState: "steady"|"motion"|"impact", accelMagnitude, online, updatedAt: ms }`.

Demo fixture counts (must stay stable for tests): **7d = 13 alerts** (Falls 2, Low SpO₂ 3, Abnormal HR 5, SOS button 3), **24h = 4**, 1 active fall 2 min ago, 2 acknowledged, 10 resolved. Alerts page page-size = 8.

### Browser-side demo events (not network contracts)

- `window` `CustomEvent("pulseguard:alert-raised", { detail: { alert } })` — raised by `simulateAlert` in demo mode; `OverviewClient`/`AlertsClient` merge it.
- `window` `CustomEvent("pulseguard:alert-updated", { detail: { id, status, at } })` — raised on demo acknowledge/resolve.
- `localStorage["pulseguard.sound"] = "1"` — siren armed on this browser.

---

## 4. Web Push contract

- Worker/API payload JSON: `{ title, body, url, tag, alertId, tone: "error"\|"warning" }`.
  - Titles: `Fall detected — PulseGuard`, `Low oxygen — PulseGuard`, `Abnormal heart rate — PulseGuard`, `SOS button pressed — PulseGuard`, `Device offline — PulseGuard`.
  - `url` = `/dashboard/alerts?focus={encoded id}`; `tag` = `pulseguard-alert-{id}`; `tone` = `error` for falls, otherwise `warning`.
- VAPID: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (all three required, else push is skipped with `skipped: true`).
- Service worker `public/sw.js` (scope `/`): `push` → `showNotification` (`requireInteraction`/vibrate for `tone === "error"`); `notificationclick` → focus existing tab + navigate to `data.url`, else open window; `pushsubscriptionchange` → postMessage `pulseguard:push-resubscribe` to open tabs.
- Successful browser subscription is POSTed to `/api/push/subscribe` by `syncWebPushSubscription()` (`lib/push-client.ts`) when the caregiver enables browser notifications in live mode; disabling removes it (`DELETE /api/push/subscribe` + `unsubscribe()`). Expired endpoints (HTTP 404/410) are deleted from `push_subscriptions` during send.

---

## 5. PostgreSQL schema (`db/schema.ts`, migration `db/migrations/0000_known_sebastian_shaw.sql`)

| Table | Key columns |
| --- | --- |
| `devices` | `id` PK (text), `public_id` unique, `name`, `patient_name`, `patient_initials`, `timezone`, `public_enabled` (default true), `hr_low` 50, `hr_high` 120, `spo2_low` 92, `fall_impact_g` 2.2, `sustained_seconds` 10, `cooldown_seconds` 15, `offline_after_seconds` 60 (default; migration `0001_cold_arclight.sql`), timestamps |
| `telemetry_samples` | `id` bigserial PK, `device_id` FK cascade, `recorded_at` timestamptz, `heart_rate` int, `spo2` int, `heart_rate_valid`, `spo2_valid`, `movement_state` text, `accel_magnitude` real, `gyro_magnitude` real, `button_pressed` bool; index `(device_id, recorded_at)` |
| `alerts` | `id` text PK, `device_id` FK, `type`, `status` (default active), `severity`, `triggered_at`, `acknowledged_at`, `resolved_at`, `heart_rate`, `spo2`, `impact_g`, `summary`, `note`, `context` jsonb; index `(device_id, triggered_at)` |
| `device_events` | `id` bigserial PK, `device_id` FK, `kind` (`online`\|`offline`\|`settings`\|`test`), `happened_at`, `detail`; index `(device_id, happened_at)` |
| `push_subscriptions` | `id` serial PK, `endpoint` unique, `p256dh`, `auth`, `label`, `created_at`, `last_seen_at` |
| `admin_users` | `id` serial PK, `email` unique, `name`, `role` (default `Primary caregiver`), `password_hash` (`scrypt:salt:hash`), `created_at` |

- `ensureDeviceRow()` lazily creates the device from env (`DEVICE_ID`, `DEVICE_PUBLIC_ID`, `DEVICE_NAME`, `PATIENT_NAME`) when missing.
- A PostgreSQL error (not just a missing URL) surfaces as `500 { error }`; it does **not** silently fall back to fixtures.

---

## 6. Environment variables (`.env.example`)

| Variable | Default / required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_DATA_MODE` | `demo` (build-time inlined) | `live` switches frontend to RTDB + API persistence. |
| `DEVICE_ID` | `esp32-living-room` | RTDB private path + DB device PK. |
| `DEVICE_PUBLIC_ID` / `NEXT_PUBLIC_DEVICE_PUBLIC_ID` | `hamim-home` | RTDB public path + `/live/{publicId}` (server / browser). |
| `DEVICE_NAME`, `PATIENT_NAME` | Living Room ESP32 / Hamim | First-run device row labels. |
| `DATABASE_URL` | — (required for live writes/worker/seed/migrate) | PostgreSQL connection string. Local live setup uses a dedicated project cluster on port 5433 (`.pgdata`, `scripts/pg-start.cmd` / `pg-stop.cmd`, role+db `pulseguard`). |
| `AUTH_SECRET` | dev fallback | HMAC key for session cookie — **must be set in production**. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | `hamim@pulseguard.local` / `pulseguard` / `Hamim` | Seed account + first-login bootstrap. |
| `SEED_DEMO_HISTORY` | off | `1` seeds 13 fixture alerts + 7 days of 20-minute telemetry samples. |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | — | Enables browser RTDB subscription (build-time). |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_DATABASE_URL`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` | `heartrealtime.firebaseapp.com` / RTDB URL / `heartrealtime` / — | Firebase Web SDK config (project `heartrealtime`, RTDB instance `heartrealtime-default`). |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | — | Optional; not read by app code (only included in `.env.local` from the Firebase web app config). |
| `FIREBASE_DATABASE_URL` | existing RTDB URL | Server/worker Admin SDK. |
| `FIREBASE_SERVICE_ACCOUNT_PATH` / `FIREBASE_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` | — | Admin credentials (pick one). The file path is read and passed to `cert()` as a parsed object (avoids the `keyFilename` deprecation warning). |
| `FIREBASE_DATABASE_SECRET` | — | Legacy RTDB database secret for REST `?auth=...`; **not read by app code** (kept in `.env.local` for reference/scripts only). |
| `FIREBASE_DATABASE_EMULATOR_HOST`, `FIREBASE_PROJECT_ID` | — | Local RTDB emulator alternative (`http://{host}/?ns={projectId}`; default namespace `heartrealtime`). |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | — | Web Push. |
| `OFFLINE_AFTER_SECONDS` | 60 (min 5) | Watchdog timeout used when the device row is created (via `ensureDeviceRow()`). Existing rows keep their stored `devices.offline_after_seconds`; update it when changing the timeout for an existing device. |
| `TELEMETRY_BATCH_MS` | 2000 (min 250) | Worker sample batching interval. |
| `CHROME_PATH`, `PULSEGUARD_URL` | — | QA scripts browser override / base URL. |

Standalone scripts load `.env.local` then `.env` via `process.loadEnvFile` (`lib/server/load-env.ts`); existing process env vars win. Next.js loads them itself for the app. `NEXT_PUBLIC_*` values are inlined at build time — rebuild after changing them.

Local workspace note: `.env.local` exists with live credentials (gitignored, never commit), the service account lives at `secrets/firebase-service-account.json` (gitignored), and the local PostgreSQL cluster data is in `.pgdata` (gitignored, port 5433).
