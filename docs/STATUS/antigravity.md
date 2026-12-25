# Status — antigravity (experience)

**Updated:** 2026-12-19 (live wiring pass)

## Done

- Pages: `/` public live, `/live/[publicId]`, `/login`, `/dashboard`, `/dashboard/alerts`, `/dashboard/device`, `/dashboard/settings`; dynamic dashboard layout with live+DB session guard and server-loaded device settings.
- Components:
  - `providers/AlertProvider.tsx` — live state, overlay, siren/sound unlock, notifications (in-tab + Web Push sync in live mode; `disableNotifications` mutes and removes Web Push subscription), toasts, demo simulation + alert-raised/updated events, live Firebase channel subscription.
  - `dashboard/DashboardShell.tsx` — 240px sidebar with groups + active badge, 64px topbar, command palette (Ctrl/⌘K, pages + alerts), notifications popover with `?focus=` deep links, profile menu, mobile drawer with scroll lock; explicit `aria-label` on all nav links (rail + drawer accessible names).
  - `dashboard/OverviewClient.tsx`, `AlertsClient.tsx`, `AlertsTable.tsx`, `DeviceClient.tsx`, `SettingsClient.tsx`, `ActivityList.tsx`.
  - `live/PublicLiveClient.tsx` — loading/offline/sensor-invalid states, HR lead card, SpO₂ gauge, readiness toggles, trigger list, footer disclaimer.
  - `alerts/AlertOverlay.tsx` — admin (Silence on this device / Acknowledge alert) vs public (Silence siren / Close alert) emergency dialog.
  - `charts/` — hand-built SVG grouped bars, donut, sparkline; `ui/` — BrandMark, Avatar, StatusPill, ToastRegion.
- Design system in `app/globals.css`: warm off-white tokens, Inter via `@fontsource-variable/inter`, responsive ≤1100 / ≤900 (64px rail) / ≤600 (hidden sidebar + full-label drawer), reduced-motion rules, focus-visible styles.
- Polish: KPI lead-card overlap fix, 6 device drill tiles, `?focus=` auto-open detail dialog, drawer full-label override at ≤900px, notification links deep-link to focused alert.
- **Live pass (2026-12-19):** verified live-mode UI via `npm run test:live` — anonymous `/dashboard` redirects to `/login`; caregiver login lands on database-backed overview; alerts page, device page (`source:database`), settings page render; public `/live/hamim-home` page renders from the real sanitized Firebase projection (shows offline state when device is idle). Screenshots saved (`screenshots/_live-dashboard.png`, `screenshots/_live-public.png`, gitignored).

## In progress

- Nothing.

## Next

1. Optional: implement public-link rotation or soften the Settings copy that says "Rotate it from the device page".
2. Optional: public page handling of `/public/{id}/enabled = false` (sharing disabled state).
3. Live-mode dashboard interaction pass in a real browser: ack/resolve buttons (Alerts page and Overview activity), Device drill tiles → decide whether `simulateAlert` should POST `/api/test/alert` in live mode instead of local-only overlay, Web Push opt-in in a non-headless browser.

## Blockers

- None for UI code. Real Web Push delivery depends on a browser granted notification permission.
