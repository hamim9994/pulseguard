# Checkpoint — 2026-12-19 — Initial build

## Goal

Deliver a complete PulseGuard prototype: public live HR/SpO₂ page, caregiver dashboard with emergency alerting (fall / abnormal HR / low SpO₂ / SOS button / offline), realtime + PostgreSQL + Web Push live stack, and zero-config demo mode — then verify and hand off.

## Decisions

- Next.js 16.5.3 App Router + React 19 + TypeScript 7 + plain CSS design system (`app/globals.css`) + `@fontsource-variable/inter` + `lucide-react` + `zod`; custom SVG charts instead of a chart library.
- Zero-config default: `NEXT_PUBLIC_DATA_MODE=demo` → fixtures + simulated vitals; reads fall back to fixtures when `DATABASE_URL` is missing; writes return 503 with guidance; auth guard only enforced when live mode **and** DB configured.
- Public data minimized: browser only reads `/public/{publicId}/live|alert`; worker writes sanitized projections (`sanitizePublicLive`, `sanitizePublicAlert`); raw samples/thresholds/history stay in PostgreSQL.
- Alert engine pure and credential-free; worker serializes telemetry processing in a promise queue; samples batched (default 2 s); public live publish throttled (750 ms); watchdog every 5 s.
- Auth: scrypt password hashes + HMAC-signed `pulseguard_session` cookie (7-day TTL); seed creates caregiver account; first-run bootstrap from `ADMIN_EMAIL`/`ADMIN_PASSWORD`.
- Telemetry schema tolerant of firmware field aliases (`hr`, `updated_at`, `movement`, `hrValid`) and 0/1 boolean flags; out-of-range fields reject the whole payload.
- `web-push` namespace import required for Turbopack build.
- Notifications toggle in Settings is wired to provider state; disabling mutes in-tab notifications and removes Web Push subscription in live mode.
- Mobile drawer restores full nav labels at ≤900px (override block after compact-rail rules); nav links always carry explicit `aria-label`s.

## Files changed (this session, cumulative)

Config/docs: `AGENTS.md`, `README.md`, `.env.example`, `database.rules.json`, `firebase.json`, `docs/SPEC.md`, `docs/CONTRACTS.md`, `docs/HANDOFF.md`, `docs/STATUS/*.md`, `docs/checkpoints/2026-12-19-initial-build.md`, `package.json`.

App: `app/layout.tsx`, `app/page.tsx`, `app/globals.css`, `app/icon.svg`, `app/login/page.tsx`, `app/live/[publicId]/page.tsx`, `app/dashboard/{layout,page}.tsx`, `app/dashboard/{alerts,device,settings}/page.tsx`, `app/api/{health,overview,alerts,device,auth/login,auth/logout,auth/me,push/subscribe,test/alert}/route.ts`, `app/api/alerts/[id]/{acknowledge,resolve}/route.ts`.

Components: `components/providers/AlertProvider.tsx`, `components/dashboard/{DashboardShell,OverviewClient,AlertsClient,AlertsTable,DeviceClient,SettingsClient,ActivityList}.tsx`, `components/live/PublicLiveClient.tsx`, `components/login/LoginForm.tsx`, `components/alerts/AlertOverlay.tsx`, `components/charts/{GroupedBarChart,AlertDonut,Sparkline}.tsx`, `components/ui/{BrandMark,Avatar,StatusPill,ToastRegion}.tsx`.

Lib/db/worker: `lib/{types,fixtures,contracts,alert-engine,auth,data-mode,format,sound,push-client}.ts`, `lib/firebase/{client,admin}.ts`, `lib/server/{env,http,store,push,load-env}.ts`, `db/{schema,index}.ts`, `db/migrations/0000_known_sebastian_shaw.sql`, `drizzle.config.ts`, `worker/index.ts`, `public/sw.js`.

Scripts: `scripts/{migrate,seed,simulate-device,engine-check}.ts`, `scripts/{interaction-check,visual-check}.mjs`.

## Verification evidence

- `npm run typecheck` → exit 0.
- `npm run test:engine` → **30/30 engine checks passed**.
- `npm run build` → success, 20 routes (13 API + 6 pages + icon).
- `node scripts/interaction-check.mjs http://localhost:3100` → **15 passed, 0 failed** (overview range 7d↔24h 13↔4 + 7 bar groups; Ctrl+K palette → `/dashboard/alerts?focus=demo-alert-01` opens detail; alerts pagination/filter/search/bulk select/detail; row ack + resolve tab counts; device fall & SOS drills overlay + acknowledge; thresholds dirty/save/discard; notification popover deep-link; profile menu → settings; settings notifications switch off/on; public live siren toggle + test siren; demo login → dashboard; 390px drawer open/navigate/close; mobile palette; mobile table horizontal scroll; zero console errors).
- `node scripts/visual-check.mjs http://localhost:3100 screenshots` → 24 screenshots, "No console errors or horizontal overflow detected."
- Demo API smoke (server `:3100`): health `{ok:true,mode:"demo",database:false,firebaseAdmin:false,webPush:false}`; overview 24h total 4/active 1; 7d total 13 (Falls 2, Low SpO₂ 3, Abnormal HR 5, SOS 3); alerts active → `demo-alert-01`; device fixture; push subscribe `configured:false`; invalid range 400; `/api/auth/me` 401; ack/login without DB 503.
- `npm run worker`, `db:migrate`, `db:seed`, `sim:device` without env → exit 1 with clear configuration messages, no crash traces.

## Open items

- Real-service verification pending credentials: PostgreSQL migrate/seed, Firebase RTDB rules deploy + Admin creds, worker + sim:device, live UI, Web Push, ESP32 firmware.
- Workspace is not a git repository yet (`git init` + first commit recommended).
- Possible follow-ups: public link rotation (or copy fix), `/public/{id}/enabled` handling on public page, persisted public alert id across worker restarts, retention jobs, live overview range semantics check.

## Exact next step

1. Demo re-check (server running on `:3100`):
   `node scripts/interaction-check.mjs http://localhost:3100` and `node scripts/visual-check.mjs http://localhost:3100 screenshots`.
2. Live bring-up once `.env.local` is filled: `npm run db:migrate`, `npm run db:seed`, `npm run build`, `npm run start -- --port 3100`, then in a second terminal `npm run worker`, and in a third `npm run sim:device -- --scenario fall`.
