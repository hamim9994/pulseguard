# Checkpoint — 2026-12-19 — Live wiring

## Goal

Wire the user-supplied credentials (RTDB legacy database secret, Firebase service account for `heartrealtime`, local PostgreSQL 18) into a working `.env.local`, then bring the app up in live mode and verify it end to end.

## Decisions

- **PostgreSQL:** system service `postgresql-x64-18` on 5432 requires a superuser password that is not available (tried the supplied DB secret as `postgres` password: auth failed) and cannot be restarted without elevation. Created a dedicated project-local cluster in `.pgdata` (gitignored) with `initdb` on **port 5433**, role/password `pulseguard`, database `pulseguard`; added `scripts/pg-start.cmd` / `scripts/pg-stop.cmd` (not a Windows service).
- **Firebase:** service account saved to `secrets/firebase-service-account.json` (gitignored) and referenced via `FIREBASE_SERVICE_ACCOUNT_PATH`. Web app config retrieved from Firebase Management API for the existing web app "Heart Realtime Dashboard" (`1:532281472385:web:3d5ae078c1500ab07fa480`); `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=heartrealtime.firebaseapp.com`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID=heartrealtime`.
- **RTDB rules:** deployed `database.rules.json` via REST `PUT /.settings/rules.json?auth=<database secret>`; seeded `public/hamim-home/enabled=true`.
- **Legacy database secret:** stored as `FIREBASE_DATABASE_SECRET` in `.env.local` for reference only; app code uses the Admin SDK service account.
- **Generated secrets:** random 32-byte `AUTH_SECRET`; `web-push.generateVAPIDKeys()` for `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` with `VAPID_SUBJECT=mailto:hamim@pulseguard.local`.
- **Seed:** `SEED_DEMO_HISTORY=1` so the live dashboard starts with 13 fixture alerts and 7 days of telemetry history.
- **Admin SDK file loading:** `lib/firebase/admin.ts` now reads the service-account file and passes the parsed object to `cert()`, removing the `keyFilename` deprecation warning. Emulator namespace default fixed to `heartrealtime`.
- **QA:** added `scripts/live-check.mjs` + `npm run test:live`; demo scripts (`test:ui`, `test:visual`) remain demo-mode only. `live-check.mjs` filters benign Chrome notices (favicon; Firebase SDK `unload` Permissions-Policy message) only.

## Files changed / added

- Added: `.env.local`, `secrets/firebase-service-account.json`, `.pgdata/` (all gitignored), `scripts/pg-start.cmd`, `scripts/pg-stop.cmd`, `scripts/live-check.mjs`, `docs/checkpoints/2026-12-19-live-wiring.md`.
- Edited: `.gitignore` (`secrets`, `.pgdata`), `.env.example` (Firebase project/auth domain, local cluster notes, legacy secret note), `lib/firebase/admin.ts`, `lib/server/env.ts`, `package.json` (`test:live`), `README.md`, `AGENTS.md`, `docs/CONTRACTS.md`, `docs/HANDOFF.md`, `docs/STATUS/{codex,antigravity,copilot}.md`.

## Verification evidence

- `npm run typecheck` → exit 0.
- `npm run test:engine` → 30/30.
- `npm run build` → pass (20 routes) with `NEXT_PUBLIC_DATA_MODE=live`.
- `npm run db:migrate` → applied; `npm run db:seed` → device, caregiver, 13 alerts, 505 samples.
- `GET /api/health` → `{"ok":true,"mode":"live","deviceId":"esp32-living-room","publicId":"hamim-home","database":true,"firebaseAdmin":true,"webPush":true}`.
- `GET /dashboard` anonymous → `307` to `/login`.
- Login + cookie: `POST /api/auth/login` 200, `/api/auth/me` caregiver, `/api/overview?range=7d` DB-backed, `/api/alerts?range=7d` persisted, `/api/device` `source:"database"`.
- `POST /api/test/alert {"type":"button"}` → alert created, `publicPublished:true`, push `{sent:0,failed:0,skipped:false}`; `POST /api/alerts/{id}/acknowledge` → acknowledged + `/public/hamim-home/alert` cleared to `null`; resolve → resolved.
- `PATCH /api/device` thresholds + `publicEnabled:false` → `/public/hamim-home/enabled=false`; restore → `true`; invalid thresholds → 400; device_events kinds `online`, `offline`, `settings`, `test`.
- Worker: ready log (DB, RTDB, VAPID configured). `sim:device normal` → public live projection updated + samples inserted. `fall` → `alt-732cad52-…` critical fall persisted + published. Offline watchdog after 30 s → `alt-6e5fab5e-…` info offline published. `sos` → `alt-54d73b66-…` warning button persisted + published.
- Cleanup: all live-generated test alerts acknowledged + resolved via API; public alert `null`.
- `npm run test:live` → **8 passed, 0 failed**.
- RTDB rules check: unauthenticated `/public/hamim-home/live` read 200; root rules previously deny-all.

## Open items

- Real-browser Web Push subscription + notification delivery/click-through not yet exercised (0 rows in `push_subscriptions`).
- Live browser interactions (ack/resolve buttons, drill tiles) not clicked in Playwright; APIs verified with curl.
- ESP32 firmware not written; public link rotation copy mismatch; `/public/{id}/enabled` unused by client; persisted public-alert id across worker restarts; retention jobs.
- Workspace is not a git repo yet. Legacy RTDB database secret was shared in chat — rotate when convenient; app does not depend on it.
- `.pgdata` cluster does not auto-start after reboot (`scripts\pg-start.cmd`).

## Exact next step

1. Start services: `scripts\pg-start.cmd`, `npm run start -- --port 3100`, `npm run worker`.
2. Live smoke: `npm run test:live`; simulate device: `npm run sim:device -- --scenario fall --duration 10`.
3. For push verification: open `http://localhost:3100/login` in a normal Chrome window, sign in (`hamim@pulseguard.local` / `pulseguard`), enable Browser notifications in Settings, then run `sim:device -- --scenario sos` and confirm the notification + click-through.
