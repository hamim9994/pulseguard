# PulseGuard — Product Specification

> Prototype health monitor for a personal ESP32 wearable. **Not a medical device.** In an emergency, contact local emergency services.

## 1. Problem & goal

A person at home wears an ESP32 with a MAX30100 (heart rate + SpO₂), an MPU6050 (accelerometer + gyro) and a physical pushbutton. Family members or caregivers need to:

1. See live heart rate and oxygen saturation from anywhere with a link.
2. Be alerted immediately when a fall, sustained abnormal heart rate, low oxygen or the SOS button is detected — with an audible siren in the browser, a visible emergency dialog and browser/push notifications.
3. Review history, acknowledge/resolve alerts, and tune detection thresholds.

## 2. Users & permissions

| Capability | Public visitor | Caregiver (admin) |
| --- | --- | --- |
| Open `/` or `/live/{publicId}` | Yes | Yes |
| See live HR, SpO₂, movement state, online/offline, sensor-invalid states | Yes (sanitized projection only) | Yes |
| Arm local siren / browser notifications / see emergency dialog | Yes (in-tab, local only) | Yes |
| Silence siren locally | Yes | Yes |
| Acknowledge / resolve an alert | No | Yes |
| Open `/dashboard`, alert history, device settings | No (live + DB requires session) | Yes |
| Receive Web Push when the tab is closed | No | Yes (subscribed browsers) |

- **Demo mode** (default, no credentials): the dashboard is open for evaluation, login accepts any credentials, and live vitals are simulated in the browser.
- **Live mode with PostgreSQL**: `/dashboard/*` redirects to `/login` without a valid session cookie; `/api/*` admin endpoints return `401`. Live mode without `DATABASE_URL` falls back to fixtures and stays open so the UI can be evaluated before infrastructure is wired.

## 3. Alert types & rules

| Type | Trigger (evaluated by `lib/alert-engine.ts`) | Severity |
| --- | --- | --- |
| `fall` | `impactDetected` from firmware, or `accelMagnitude ≥ fallImpactG` with `movementState = impact` or `gyroMagnitude ≥ 90` | critical |
| `abnormal_hr` | Valid HR `< hrLow` or `> hrHigh` continuously for `sustainedSeconds` | warning (critical if HR ≥ 150 or ≤ 40) |
| `low_spo2` | Valid SpO₂ `< spo2Low` continuously for `sustainedSeconds` | warning (critical if SpO₂ < 88) |
| `button` | Rising edge of `buttonPressed`, or a new `buttonPressCount` | warning |
| `offline` | Watchdog: no telemetry for `offlineAfterSeconds` (default 60 s, from worker receive time) | info |

- `cooldownSeconds` (default 15 s) suppresses repeated triggers of the same type.
- Duplicate `seq` snapshots are ignored. Stale excursions reset when readings return to range.
- Defaults: HR 50–120 bpm, SpO₂ low 92%, fall impact 2.2 g, sustain 10 s, cooldown 15 s, offline 60 s.
- The offline alert auto-resolves on the next telemetry sample after a disconnect.
- Worker restarts do not fake a reconnect: a cached RTDB node older than the device's `offlineAfterSeconds` (or without a device timestamp) is treated as offline state, with open offline alerts reconciled from PostgreSQL rather than duplicated.
- Reference firmware uploads one median vitals snapshot per ~20 s quiet window (plus immediate SOS/impact/online snapshots). Sustained HR/SpO₂ checks advance per received snapshot, so on that cadence they evaluate about every 20 s rather than every second; the 60 s offline timeout tolerates up to two missed/late windows before raising an offline alert.

### Alert lifecycle

`active` → (caregiver acknowledges) → `acknowledged` → (caregiver resolves) → `resolved`. Resolved alerts are immutable. Acknowledge and resolve clear the active public alert if it matches; public visitors can only silence their own tab.

### Delivery

- **Worker** persists the alert, publishes the sanitized active alert to `/public/{publicId}/alert`, and sends Web Push to subscribed caregiver browsers (tag per alert, critical alerts use `requireInteraction`).
- **Dashboard / public page** subscribed to Firebase sees the alert and opens `AlertOverlay` with the siren state.
- **Siren**: Web Audio two-tone loop, requires one user gesture to unlock; preference persists in `localStorage` (`pulseguard.sound`).
- **Notifications**: Notification API for in-tab alerts (when permission granted); Service Worker `push` handler (`public/sw.js`) for background Web Push.

## 4. Pages

### 4.1 Public live page — `/` and `/live/{publicId}`

- Top bar: PulseGuard brand, Live/Offline status dot, link to caregiver dashboard.
- Header: patient name + "live vitals", data source + "Updated X ago" relative time, Online/Offline pill.
- **States**:
  - Loading/connecting: no data yet → offline/connecting chip until first snapshot.
  - Offline: banner "Waiting for the device to reconnect", last-known vitals retained, "Last known" chip.
  - Sensor-invalid: HR/SpO₂ show `—` with guidance ("No valid pulse reading — check finger contact" / "Invalid reading — check sensor contact"), gauges drop to 0.
- Heart rate lead card (ink background): big reading, status line, resting-range scale 40–140 with marker, pulse wave trace.
- SpO₂ card: reading, status line, 0–100% gauge with 92% threshold marker, movement state + accel magnitude footer.
- Emergency readiness card: siren switch, browser notification switch, "Play short test", readiness pill (Siren ready / Not armed).
- "What triggers an alert" list: fall/impact, unusual HR/oxygen, SOS pushbutton.
- Footer: prototype/medical disclaimer + dashboard link.
- No server data fetching in demo mode; live mode subscribes to `/public/{publicId}/live|alert` via Firebase Web SDK (only if `NEXT_PUBLIC_FIREBASE_API_KEY` is set).

### 4.2 Login — `/login`

Split card: form (email, password with show/hide, error alert, submit) + ink visual panel with feature list. Demo prefills `hamim@pulseguard.local` / `pulseguard` and accepts any non-empty credentials after ~350 ms. Live posts `/api/auth/login` and redirects to `/dashboard`.

### 4.3 Dashboard shell

- 240px sidebar (`#F3F1F0`) with brand, grouped nav (Monitor: Overview, Alerts with active-count badge; Manage: Device, Settings), public live card ("Share live vitals / Open live view"), device-connected note.
- 64px top bar: page title, search trigger (`Ctrl/⌘ K`), notifications bell with unread badge + popover, profile menu (Settings, Public live page, Sign out).
- Command palette: searches pages and alerts; alert results deep-link to `/dashboard/alerts?focus={id}`.
- Notification links deep-link to `/dashboard/alerts?focus={id}`, which auto-opens the alert detail dialog.
- Mobile: drawer with full labels, backdrop, close button, body scroll lock.

### 4.4 Overview — `/dashboard`

- Page head: "Health overview" title, subtitle, range switcher (24 hours / 7 days, default 7 days), Export (CSV), Live page.
- KPI row:
  - Heart rate (lead, ink card): live reading, "Within resting range · Updated just now", trend badge vs 1 h average, pulse trace.
  - Oxygen saturation: reading, sparkline, delta vs 1 h average + normal range note, Stable pill.
  - Movement state: state + accel magnitude + gyro note, sparkline, "No impact" pill.
  - Alerts today: count, active/acknowledged breakdown, delta vs yesterday pill.
- Charts row:
  - "Heart rate rhythm" grouped bars (Average HR `#292633`, Resting baseline `#6D8C82`) with legend, gridlines, hover tooltip with pointer.
  - "Alert mix" donut (Falls graphite `#292633`, Low SpO₂ mauve `#776C82`, Abnormal HR ochre `#AD824F`, SOS button sage `#6D8C82`, track `#EAE6E5`), center total, legend with counts and percentages.
- Lower row: Recent alerts card (5 rows, type filter, View all, pagination) + Activity feed (device + alert events, up to 8).
- Demo totals: 13 alerts in 7 days (2 falls, 3 low SpO₂, 5 abnormal HR, 3 SOS), 4 in 24 hours, 1 active fall 2 min ago.

### 4.5 Alerts — `/dashboard/alerts`

- Summary tiles: Active now, Acknowledged, Resolved, Total logged.
- Status tabs with counts (All / Active / Acknowledged / Resolved), search, type filter, Clear filters, Export CSV.
- Table: checkbox column, Alert (avatar + type + summary), Vitals, Time (relative + absolute), Status pill, row actions (view details, acknowledge, resolve). Page size 8. Detail dialog with vitals, note, timeline, actions. Focus deep-link support. Horizontal scroll on narrow screens.

### 4.6 Device — `/dashboard/device`

- Connection card (ESP32 · MAX30100 · MPU6050, RTDB transport, last telemetry, worker status).
- Public live page card: `/live/{publicId}` copy field, public sharing switch, privacy note, copy/open actions.
- Sensors card: MAX30100, MPU6050, pushbutton tiles with live values.
- Alert thresholds form (6 fields, validation via API on save): dirty state pill + Discard, Save changes.
- Test tools: Test siren, Test notification, Simulate a fall, Simulate SOS button, Simulate abnormal HR, Simulate low SpO₂. Demo drills open the local emergency overlay and are reflected on Overview/Alerts in the same tab.

### 4.7 Settings — `/dashboard/settings`

- Emergency delivery: siren switch (with blocked-audio hint), browser notifications switch (Web Push subscription in live mode), test siren / test notification buttons.
- Caregiver profile summary + monitored person / primary device / session mode info.
- Data & privacy tiles: PostgreSQL history retention note, private-by-default explanation, public live link management.

## 5. Design system

### Tokens

| Token | Value | Use |
| --- | --- | --- |
| canvas | `#FAF9F8` | page background |
| sidebar | `#F3F1F0` | sidebar / drawer panel |
| surface | `#FFFFFF` | cards, topbar, table |
| border | `#E7E3E2` | hairlines |
| ink | `#181622` | primary buttons, header band, dark cards, current page |
| ink hover | `#302C39` | hover on ink |
| copy on ink | `#D8D4DF` | supporting copy on dark |
| text primary | `#201D25` | headings/body |
| text secondary | `#514D56` | supporting copy |
| muted | `#68636D` | metadata/labels |
| inset | `#F5F3F2` | inputs/tiles |
| hover / selected | `#EAE6E5` | active nav, selected rows, tracks |
| row hover | `#F8F6F5` | table rows |
| mint detail | `#E6F3ED` bg / `#28584B` text | secondary detail buttons/badges |
| success pill | `#E8F3ED` / `#26644C` | resolved, online, stable |
| warning pill | `#F8EFE0` / `#865823` | acknowledged, motion |
| error pill | `#F8EAE9` / `#A43A3D` | active, offline, invalid |
| neutral pill | `#EAE6E5` / `#514D56` | neutral states |
| chart bars | `#292633`, `#6D8C82` | grouped bars + legend |
| donut slices | `#292633`, `#776C82`, `#AD824F`, `#6D8C82`; track `#EAE6E5` | alert mix |

### Type & shape

- Inter (variable, bundled via `@fontsource-variable/inter`), system fallback.
- Body 14px; metadata 12–13px; page title 22px/800; topbar title 20px/700; card titles 15–16px/700; lead KPI 30px/800; supporting metrics 26px/700; sidebar/table labels uppercase compact; chart axes 11px/500.
- Cards: 10px radius, 1px border, shadow `0 1px 2px rgba(24,22,34,0.04)`.
- Desktop content padding 28px vertical / 32px horizontal, row gap 24px, grid gap 16px.

### Responsive breakpoints

| Breakpoint | Behaviour |
| --- | --- |
| ≤1240px | tighter grids; lower panels adapt |
| ≤1100px | KPI grid → 2 columns; charts stack; lower panels stack |
| ≤900px | sidebar collapses to 64px icon rail (labels visually hidden, accessible names kept); tighter padding; topbar padding 24px |
| ≤600px | sidebar hidden; hamburger opens full-label drawer; topbar search becomes icon button; profile text hidden; content padding 16px; KPI grid → 1 column; table scrolls horizontally inside its wrapper; page title hidden if needed |

### Accessibility & motion

- Semantic landmarks, `aria-current` on active nav, `aria-label` on icon-only controls (including collapsed rail links with badge counts), switches with `role="switch"` + `aria-checked`.
- Dialogs: `role="alertdialog"` / `role="dialog"`, `aria-modal`, labelled/described, focus moved to primary action, Escape closes, focus restored, body scroll locked.
- Toasts in `aria-live` region; charts have text/accessible labels; donut exposes `role="img"` summary; table checkboxes labelled per row.
- `prefers-reduced-motion: reduce` disables animations/transitions, pulse traces and siren rings.

## 6. Data modes

| | Demo (default) | Live |
| --- | --- | --- |
| `NEXT_PUBLIC_DATA_MODE` | unset / `demo` | `live` |
| Vitals | simulated in browser | RTDB `/public/{publicId}/live` via Firebase Web SDK |
| Alerts | 13 fixtures + in-tab drills (custom events sync Overview/Alerts) | PostgreSQL via `/api/*` + RTDB `/public/{publicId}/alert` |
| Acknowledge/resolve | local state + events | `POST /api/alerts/{id}/acknowledge\|resolve` |
| Device settings | local component state | `PATCH /api/device` → PostgreSQL + RTDB enabled flag |
| Auth | any credentials | session cookie from `/api/auth/login`; dashboard guard |
| Web Push | not used | `/api/push/subscribe` + worker `web-push` |

## 7. Privacy & retention

- RTDB `/devices/{deviceId}/live` is private (rules deny read). Only the worker (Admin SDK) reads it.
- RTDB `/public/{publicId}` is publicly readable and contains only the sanitized live projection (rounded HR, SpO₂, validity flags, movement state, accel magnitude, online, updatedAt) and the sanitized active alert.
- Raw accelerometer/gyro samples, thresholds, alert history and notes never appear on the public page.
- PostgreSQL stores the received telemetry snapshots batched by the worker (reference firmware: one median sample per ~20 s window, plus immediate SOS/impact snapshots), alerts, device events, push subscriptions and caregiver accounts. The settings copy states 90-day raw / 12-month hourly rollups as the intended retention policy; automated retention jobs are not implemented yet.

## 8. Out of scope / known limits

- Not a certified medical device; heuristics are prototype thresholds, not diagnoses.
- Single device / single patient per deployment (one `DEVICE_ID`, one monitored person); schema supports more devices but UI is single-device.
- Automated data-retention/rollup jobs, multi-user invitation flows, password reset and email verification are not implemented.
- Fall detection is event/heuristic based (no free-fall → stillness staging yet).
