# Checkpoint — ESP32-C3 firmware (2026-12-23)

## Goal

Deliver the PulseGuard wearable firmware for the ESP32-C3 SuperMini (MAX30100 + MPU6050 + SSD1306 + GPIO10 SOS) with a self-hosted Wi-Fi setup hotspot/captive portal and RTDB telemetry matching the backend contract — without embedding home Wi-Fi credentials and without backend changes.

## Decisions

- **Self-hosted portal** using only core-bundled `WiFi`, `WebServer`, `DNSServer`, `Preferences`, `HTTPClient`, `WiFiClientSecure` (no Wi-FiManager library).
  - AP: `PulseGuard-Setup` / `pulseguard123`, IP `192.168.4.1`, channel 1, max 4 clients; wildcard DNS + 302 redirect on unknown GET/HEAD paths.
  - Routes: `GET /` (setup page, ASCII-only, PulseGuard tokens, SSIDs rendered via `textContent`), `GET /scan` (2.4 GHz scan, dedupe by strongest RSSI, sorted), `GET /status` (`portal`/`joining`/`connected`, message, saved SSID), `POST /save` (SSID 1–32, pass empty or 8–63; NVS write; JSON reply then join).
- **NVS**: `Preferences` namespace `pulseguard`, keys `ssid`/`pass`. No credentials in source.
- **Portal/network state machine**: `CONNECTING_SAVED` (15 s timeout, fail-fast ~1.2 s), `ONLINE`, `RECONNECTING` (retry saved network every ~8 s; open auto-closing portal after 30 s), `PORTAL` (boot/hold portals never auto-close; runtime portal auto-closes when saved network returns), `PORTAL_JOINING` (AP+STA keeps hotspot alive; error stays in portal with message; timeout ~18 s), `PORTAL_CLOSING` (~1.6 s "Connected" then AP/DNS/server stop, back to STA). Hold GPIO10 ~1.5 s at power-on forces portal.
- **Wiring/I2C**: SDA GPIO8, SCL GPIO9, 100 kHz, 50 ms timeouts; SSD1306 `0x3C`; MAX30100 `0x57` (IR 11 mA); MPU6050 `0x68`; SOS GPIO10 → GND, `INPUT_PULLUP`, 45 ms debounce.
- **Sensors**: independent non-blocking init/retry (~3 s), no `while(1)`; MAX30100 validity HR 30–220 / SpO2 50–100 else `0` + `*Valid:false`; MPU all-zero read streak (~1 s) marks not ready and retries.
- **Motion**: dynamic accel `|norm/16384 − 1|` clamp 0–64 g; gyro `norm/131` clamp 0–8000 °/s. `impact` if accel ≥ 0.8 g or (accel ≥ 0.4 g and gyro ≥ 90 °/s); `motion` if accel > 0.25 g or gyro > 35; else `steady`. Impact latch captures peak and triggers immediate publish (retrigger rate-limit ~800 ms); latch clears only after successful publish.
- **SOS button**: edge press queues pending press; strict `true` → 2xx → `false` follow-up alternation; failed publishes retry with 5 s backoff; press during pending release triggers immediate `true` after release ack. `buttonPressCount` omitted. Boot debouncer seeded from pin level so hold-to-portal creates no phantom press.
- **Payload**: matches `telemetrySchema`; omits `buttonPressCount`, `impactG`; `impactDetected:false`; `updatedAt` epoch ms only after NTP sync (omitted otherwise); `seq` increments every publish attempt; `online:true`.
- **Transport**: HTTPS PUT keep-alive via `WiFiClientSecure` (`setInsecure()` prototype) + `HTTPClient` (`setReuse(true)`); drain 2xx body with `getString()`; on failure `http.end()` + `tlsClient.stop()` and re-begin next attempt. 1 Hz + immediate on SOS/impact; 5 s failure backoff. NTP `configTime` with public pool servers.
- **Toolchain**: `esp32:esp32` core 3.3.12, board `esp32:esp32:esp32c3` with `CDCOnBoot=cdc`; libraries `MAX30100_milan` 1.3.0, `MPU6050` 1.4.5, `Adafruit SSD1306` 2.5.18, Adafruit GFX/BusIO. Legacy `MAX30100` 1.0 library is incompatible/conflicting.

## Files changed

- **New** `firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino` — complete sketch.
- **New** `firmware/README.md` — wiring, board/library setup, hotspot/captive portal guide, behavior, payload table, security notes, troubleshooting, backend test steps.
- **Updated** `README.md` — firmware feature bullet, firmware section (setup portal + payload semantics), architecture map `firmware/`, updated not-yet-verified note.
- **Updated** `docs/CONTRACTS.md` §1.1 — note documenting reference firmware's deliberate omissions.
- **Updated** `docs/HANDOFF.md` — new firmware section, evidence table, open item 3, pitfalls, next commands.
- **Updated** `docs/STATUS/codex.md` — firmware done/in-progress/next/blockers.
- **Removed** empty `esp32_code/` folder (stale references replaced).
- No app/API/DB/worker source changes.

## Verification evidence

Run from `D:\Hamim\project\healthmonitoring` (Windows, PowerShell 5):

| Check | Command | Result |
| --- | --- | --- |
| Compile | `arduino-cli.exe compile --fqbn "esp32:esp32:esp32c3:CDCOnBoot=cdc" --warnings default firmware\pulseguard_esp32c3` | **exit 0**, 1,227,741 bytes (93%) flash, 40,392 bytes (12%) RAM, no warnings/errors |
| Payload/engine | ad-hoc `npx tsx` check against `telemetrySchema`, `normalizeTelemetry`, `evaluateTelemetry` | schema passes for synced steady / unsynced invalid / max-clamp impact; out-of-range `accelMagnitude:64.001` rejected; SOS edge → `button` alert, release/follow-up/same-latch no alert, second press after cooldown → `button`; impact 2.5 g → `fall`, 0.9 g impact only → no `fall` |
| Engine regression | `npm run test:engine` | 30/30 passed |
| Types | `npm run typecheck` | exit 0 |
| Stale refs | grep docs/README for `esp32_code` / `PulseGuardESP32` | none remaining; `esp32_code/` removed |

## Open items

- Physical hardware verification: flash over USB, confirm OLED, MAX30100 readings, MPU6050 accel/gyro, GPIO10 SOS, captive portal behavior on real phones (iOS/Android captive prompt), HTTPS keep-alive to live RTDB, and end-to-end worker alerts/failover.
- Prototype caveats called out in docs: `setInsecure()` TLS, fixed hotspot password, unauthenticated RTDB write rule, 93% flash with default partition (use larger app partition scheme if needed).

## Exact next step

Flash with Arduino IDE (`ESP32C3 Dev Module`, USB CDC On Boot: Enabled) or run the compile check above, then follow `firmware/README.md` → "Testing with the backend": start `scripts\pg-start.cmd`, server on `:3100`, `npm run worker`, power the board, join `PulseGuard-Setup` (`pulseguard123`) and open `http://192.168.4.1/`.
