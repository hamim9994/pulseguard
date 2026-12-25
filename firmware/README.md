# PulseGuard ESP32-C3 firmware

Sketch: [`pulseguard_esp32c3/pulseguard_esp32c3.ino`](pulseguard_esp32c3/pulseguard_esp32c3.ino)

Firmware for the ESP32-C3 SuperMini wearable. It samples the MAX30100 pulse oximeter and MPU6050 accelerometer/gyro, shows status on a 0.96" SSD1306 OLED, watches a physical SOS button, and writes the telemetry snapshot expected by the PulseGuard worker to Firebase RTDB once per ~20 s measurement window (plus immediately when coming online, on an SOS press edge/release and on an impact).

The setup Wi-Fi hotspot and captive portal are **self-hosted by this sketch** using only libraries bundled with the ESP32 Arduino core (`WiFi`, `WebServer`, `DNSServer`, `Preferences`). No external Wi-Fi manager library is used, and **no Wi-Fi credentials are stored in this repository**.

---

## Hardware and wiring

Board: **ESP32-C3 SuperMini** (3.3 V logic). Sensors are 3.3 V only — do not power them from 5 V.

| Signal | ESP32-C3 pin | Connects to |
| --- | --- | --- |
| I2C SDA | GPIO9 | SSD1306 SDA, MAX30100 SDA, MPU6050 SDA (shared bus) |
| I2C SCL | GPIO8 | SSD1306 SCL, MAX30100 SCL, MPU6050 SCL (shared bus) |
| SOS button | GPIO10 | One side to **GND**; other side to GPIO10. Internal pull-up is enabled; pressed = LOW. |
| Power | 3V3 / GND | All three modules (`VIN`/`VCC` on 3.3 V, common GND) |

- I2C runs at **100 kHz** with a 50 ms transaction timeout so a missing sensor cannot hang the loop.
- I2C addresses: SSD1306 `0x3C`, MAX30100 `0x57`, MPU6050 `0x68` (tie MPU6050 `AD0` to GND for `0x68`).
- The MAX30100's IR LED current is set to **11 mA**.
- **Wi-Fi TX power is capped at 8.5 dBm** (`WIFI_POWER_8_5dBm`). Some ESP32-C3 SuperMini boards have a poorly matched onboard antenna that makes the SoftAP invisible and stalls STA authentication at full TX power; 8.5 dBm is reliable on those boards and still plenty for a phone next to the device or a home router.
- **MPU6050 clones:** many modules sold as "MPU6050" actually contain an MPU6500/MPU9250-family part whose `WHO_AM_I` is `0x70`–`0x74` instead of `0x68`. The sketch accepts those IDs and logs `[sensor] MPU6050-compatible WHO_AM_I=0x70 accepted`; read values use the same basic register map.
- The SOS button on GPIO10 doubles as the **hold-at-boot** button to force the setup portal.
- The onboard RGB LED and strapping pins are not used by this sketch.

---

## Arduino IDE / arduino-cli setup

Tested against the bundled Arduino IDE 2 toolchain in this workspace:

- **Board:** `ESP32C3 Dev Module` (`esp32:esp32:esp32c3`)
- **USB CDC On Boot:** **Enabled** (so `Serial` at 115200 shows boot logs over USB)
- **ESP32 Arduino core:** `esp32:esp32` **3.3.12**
- **Partition scheme:** default works (compiled sketch is ~94% of the 1.2 MB app partition). If uploading reports the program is too large, pick a larger app scheme (for example **Huge APP (3MB No OTA/1MB SPIFFS)**).

Install these exact **Library Manager** entries (verified against the Arduino Library Index — the names differ from what older tutorials call them):

| Search for | Select in Library Manager (name / author) | Version | Notes |
| --- | --- | --- | --- |
| `MAX30100_milan` | **MAX30100_milan** — OXullo Intersecans / Gabriel Gazola Milan | 1.3.0 | Provides `MAX30100_PulseOximeter.h` / `PulseOximeter`. |
| `MPU6050` | **MPU6050** — **Electronic Cats** (not "Jeff Rowberg / I2Cdevlib") | 1.4.5 | This is the published Electronic Cats fork of the I2Cdevlib `MPU6050` library and it **bundles `I2Cdev` inside `src/`** — no separate `I2Cdev` library is needed. It is the only entry named `MPU6050` (capitalized) in Library Manager. |
| `Adafruit SSD1306` | **Adafruit SSD1306** — Adafruit | 2.5.18 | When prompted (or via "Install all"), accept dependencies **Adafruit GFX Library** (2.0.1) and **Adafruit BusIO** (1.17.4). |

Already installed in this workspace and verified with a clean compile: `Adafruit BusIO` 1.17.4, `Adafruit GFX Library` 2.0.1, `Adafruit SSD1306` 2.5.18, `Adafruit Unified Sensor` 1.2.0 (unused by this sketch — not required), `MAX30100_milan` 1.3.0, `MPU6050` 1.4.5. `ArduinoJson` 7.4.3 is also present but unused by the firmware.

> **Do not pick the wrong libraries from the search results:**
> - For the IMU, search `MPU6050` and choose **MPU6050** with author **Electronic Cats**. Do **not** install "Adafruit MPU6050" (different API), "MPU6050_light", "MPU6050_tockn" or lowercase `mpu6050` (Ewan Leng McCairn) — the sketch uses the I2Cdevlib API (`MPU6050 mpu(0x68, &Wire)`, `initialize()`, `getAcceleration()`, `getRotation()`, `setDLPFMode()`, `setRate()`).
> - For the oximeter, choose **MAX30100_milan** — do **not** install the legacy **MAX30100** library by Connor Huffine (1.0). It has `MAX30100.h` but no `MAX30100_PulseOximeter.h` and can conflict at include time. Remove the legacy one if already installed.
> - The board package (`esp32` by Espressif Systems 3.3.12) comes from **Boards Manager**, not Library Manager.

### Compile check (no hardware needed)

```powershell
& "C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe" compile `
  --fqbn "esp32:esp32:esp32c3:CDCOnBoot=cdc" `
  "D:\Hamim\project\healthmonitoring\firmware\pulseguard_esp32c3"
```

Last verified (2026-12-24): compile succeeds (exit 0, no warnings/errors from the sketch). The latest build — quiet 20 s window, validated 14-byte MPU burst read, and MAX30100 FIFO reset/overflow recovery — uses **1,233,823 bytes (94%) of program storage** and **40,456 bytes (12%) of dynamic memory**, and was **flashed to an ESP32-C3 SuperMini on COM5** via `arduino-cli upload`. It includes temporary bring-up diagnostics: reset reason, I2C probe + MPU `WHO_AM_I`, sensor state, portal heartbeat with TX power, `[pox]` lines, raw `R:` pulse-oximeter samples (`PULSEOXIMETER_DEBUGGINGMODE_RAW_VALUES`) and 2 s `[mpu]` raw lines. Earlier builds: quiet-window-only `1,233,369` bytes / `40,448` bytes RAM (not flashed before the port disappeared), and initial hardware bring-up `1,231,263` bytes (93% flash) / `40,416` bytes RAM (flashed, all three sensors ready, `PulseGuard-Setup` observed at 79% signal).

---

## Wi-Fi setup hotspot and captive portal

On first boot (no saved credentials), if the saved network cannot be joined, when the button is held at power-on, or after runtime Wi-Fi loss, the device opens its own setup network:

| Setting | Value |
| --- | --- |
| Hotspot SSID | `PulseGuard-Setup` |
| Hotspot password | `pulseguard123` |
| Portal address | `http://192.168.4.1/` |
| Band | 2.4 GHz (the ESP32-C3 has no 5 GHz radio) |

The portal is captively redirected (wildcard DNS + 302 on unknown URLs). If a phone/laptop does not open it automatically, stay on `PulseGuard-Setup` and browse to `http://192.168.4.1/`.

1. Connect a phone/laptop to `PulseGuard-Setup` with password `pulseguard123`.
2. Open the setup page. It scans for nearby **2.4 GHz** networks (wait a few seconds), shows signal strength and whether each is secured, and asks for the network password (leave blank for an open network).
3. Pick a network (or type its SSID), enter the password, and tap **Save & connect**.
4. The device saves the SSID/password in ESP32 NVS and joins the network. The hotspot stays up while joining so the page can show progress; on success it shows **Connected** and the hotspot closes after about 2 seconds. The OLED then shows the device IP.
5. If the password is wrong, the network is not found, or the join times out (~18 s), the portal **stays open** and shows the error so you can fix the details and retry — no reflashing needed.

### Forcing the portal later

- Hold the **SOS button (GPIO10)** while powering on for about **1.5 seconds**. The OLED shows `Hold for setup`; the portal opens and stays open until new credentials are saved.
- Otherwise saved credentials are used automatically.
- If Wi-Fi drops at runtime, the device keeps sampling and retries the saved network every ~8 seconds. After ~30 seconds offline it opens the portal in **auto-close** mode: the hotspot stays available while it keeps retrying the saved network in the background and closes automatically if the saved network returns. Saving new credentials in the portal takes precedence.
- A button held through boot/hold does **not** generate a phantom SOS press after release.

To wipe saved credentials, erase flash before uploading (`Erase All Flash Before Sketch Upload` or `esptool.py erase_flash`).

---

## Sensor and telemetry behavior

- **Independent, non-blocking init/retry.** Each sensor is initialized separately and retried every ~3 s if missing; a dead MAX30100 or MPU6050 never blocks the OLED, button, or other sensor (there are no blocking `while(1)` init loops). OLED shows `POX:OK/--` and `MPU:OK/--`.
- **MAX30100 (pulse oximeter).** `pox.update()` is called every loop, and the library's 16-sample FIFO (160 ms at 100 Hz) is kept quiet by uploading only between measurement windows. A **20 s window** ignores the first **5 s** warm-up, then samples `getHeartRate()` / `getSpO2()` once per second. At window end the median of valid samples is taken separately for HR and SpO2, requiring at least **5 valid samples** per metric; otherwise that metric becomes `0` + invalid. Heart rate is valid only in 30–220 bpm and SpO2 in 50–100%. A value is only considered valid when the sensor is ready; invalid or not-ready vitals are sent as `0` with `heartRateValid:false` / `spo2Valid:false`, so OLED/dashboard show "—" instead of a bogus number. After `pox.begin()` (which calls `Wire.begin()` and raises the bus to 400 kHz) and after OLED/MPU init, the sketch restores `Wire.setClock(100000)` and the 50 ms timeout. **FIFO recovery:** `MAX30100_milan` computes the pending sample count as `(writePtr − readPtr) & 15`, which reads as `0` when the 16-deep FIFO is completely full and pointers wrap onto each other — the library then believes the FIFO is empty forever. The sketch clears the pointers/overflow counter (regs `0x02`, `0x04`, `0x03`) at init, before `loop()`, and after every successful publish, and also polls the overflow counter (`0x03`) every 50 ms and resets on a non-zero value, logging `[pox] fifo overflow (...) -> reset`.
- **MAX30100 diagnostics.** Every ~5 s while ready Serial prints `[pox] hr=... spo2=... redBias=... sec=... samples=a/b avg=.../...` (raw library outputs, red LED current bias, window progress/valid counts and last medians). `PULSEOXIMETER_DEBUGGINGMODE_RAW_VALUES` also prints raw `R:ir,red` samples at ~100 Hz (temporary bring-up diagnostic). At window end it prints `[vitals] window done: HR=... SpO2=... -> upload due`. If HR/SpO2 stay `0`, check whether raw `hr`/`spo2` stay 0 (sensor/contact/LED strength: next try `MAX30100_LED_CURR_24MA` in `POX_IR_LED_CURRENT`) or raw values look valid but `<5` window samples are valid.
- **MPU6050 (accelerometer + gyro).** Sampled every ~20 ms (±2 g, ±250 °/s, 42 Hz DLPF). Acceleration, temperature and gyro are fetched in **one 14-byte burst** starting at `0x3B` (up to 3 retries, requiring all 14 bytes) instead of separate `getAcceleration()` / `getRotation()` calls; the shared I2C buffer could otherwise return stale/mixed bytes after a short read and produce false ~0.96 g impact spikes. A 2 s `[mpu] raw ...` line is printed for bring-up. If the sensor is absent or reads all-zero values for ~1 s, it is marked not ready and values fall back to `0 g` / `0 °/s` / `steady` while init is retried.
- **Motion classification.** Dynamic acceleration is `|norm(accel)/16384 − 1.0| g`; gyro magnitude is `norm(gyro)/131.0 °/s`.
  - `impact`: dynamic accel ≥ 0.8 g, or dynamic accel ≥ 0.4 g with gyro ≥ 90 °/s
  - `motion`: dynamic accel > 0.25 g or gyro > 35 °/s
  - `steady`: otherwise
- **Impact latch.** On an impact, the peak acceleration and gyro during the impact are latched and published immediately as `movementState:"impact"` (so the worker's fall rule sees the real peak even if the next periodic sample lands after the spike). The latch clears only after a successful publish.
- **SOS button.** Debounced ~45 ms on GPIO10, active LOW. Only a press **edge** sets a pending press. The firmware strictly alternates `buttonPressed:true` → acked → `buttonPressed:false` follow-up so the worker's edge detector raises exactly one SOS alert per press, even if publishes fail or the device reboots. `buttonPressCount` is intentionally omitted (the worker counts edges; a reboot-reset counter would cause false alerts).
- **Publish schedule.** One snapshot per completed 20 s window, plus immediate snapshots when entering online, on an SOS press edge (followed by the release snapshot) and on an impact. A successful publish resets the MAX30100 FIFO (TLS can block the loop for >160 ms) and restarts the measurement window so blocking network I/O never overlaps sample collection; failures keep the pending snapshot and retry after ~5 s backoff. `seq` increments on every publish attempt; the worker drops consecutive snapshots with an equal `seq`.
- **Time.** NTP (`pool.ntp.org`, `time.google.com`, `time.cloudflare.com`) is still requested once online for the OLED `NTP:OK/--` indicator, but timestamps no longer depend on it. Every PUT body contains `"updatedAt":{".sv":"timestamp"}`; Firebase RTDB resolves that server-value placeholder to epoch milliseconds on write, so the stored field is always a numeric timestamp.
- **OLED.** Refreshed every ~500 ms without blocking `delay()`. In setup mode it shows the hotspot SSID/password/IP and join status; online it shows the last completed window's HR/SpO2 (`--` until a window with enough valid samples), dynamic g, gyro, movement state, SOS state, transmit `seq`, sensor status, IP, NTP status and failed-publish count.

---

## Payload contract

The sketch sends `HTTP PUT` with `Content-Type: application/json` to:

```
https://heartrealtime-default-rtdb.firebaseio.com/devices/esp32-living-room/live.json
```

The URL is built from `PG_RTDB_HOST` and `PG_DEVICE_ID` at the top of the sketch. Keep `PG_DEVICE_ID` equal to the backend `DEVICE_ID` (default `esp32-living-room`). This is the whole snapshot replace accepted by `database.rules.json`. The worker validates every payload with `telemetrySchema` in `lib/contracts.ts` (documented in [`docs/CONTRACTS.md`](../docs/CONTRACTS.md) §1.1); **out-of-range values reject the whole payload**, so all fields are clamped in firmware.

Example (valid vitals, steady, button released; `updatedAt` is resolved by RTDB from the `.sv` placeholder):

```json
{
  "heartRate": 78,
  "heartRateValid": true,
  "spo2": 97,
  "spo2Valid": true,
  "accelMagnitude": 0.012,
  "gyroMagnitude": 1.25,
  "movementState": "steady",
  "impactDetected": false,
  "buttonPressed": false,
  "seq": 41,
  "online": true,
  "updatedAt": 1797690000000
}
```

| Field | Range / values | Notes |
| --- | --- | --- |
| `heartRate` | integer 0–300 | 0 when invalid/not ready. |
| `heartRateValid` | boolean | `true` only when MAX30100 is ready and 30 ≤ HR ≤ 220. |
| `spo2` | integer 0–100 | 0 when invalid/not ready. |
| `spo2Valid` | boolean | `true` only when MAX30100 is ready and 50 ≤ SpO2 ≤ 100. |
| `accelMagnitude` | 0–64 g (3 decimals) | Dynamic acceleration magnitude; impact snapshot uses the latched peak. |
| `gyroMagnitude` | 0–8000 °/s (2 decimals) | Gyro magnitude; impact snapshot uses the latched peak. |
| `movementState` | `steady` \| `motion` \| `impact` | Classification above. |
| `impactDetected` | always `false` | Fall is inferred by the worker from `accelMagnitude` + `movementState:"impact"` / `gyroMagnitude`; `impactG` is never sent. |
| `buttonPressed` | boolean | Strictly alternating `true` then `false` pulses on SOS press edges. |
| `seq` | unsigned integer | Increments on every publish attempt (including retries). |
| `online` | always `true` | Snapshots are only sent while online. |
| `updatedAt` | epoch ms (number in RTDB) | Raw PUT body sends `{"updatedAt":{".sv":"timestamp"}}`; RTDB stores the resolved server time in ms. Never omitted or sent as 0. |

`buttonPressCount` and `impactG` are intentionally omitted (see `docs/CONTRACTS.md` for how the worker handles their absence). The raw request body therefore ends with `"updatedAt":{".sv":"timestamp"}}`; the worker still uses its own receive time for DB `recorded_at`, public `updatedAt` and offline watchdog.

---

## Prototype security notes

- `WiFiClientSecure::setInsecure()` is used — the connection is encrypted but the Firebase server certificate is **not validated**. For a personal prototype this matches the existing RTDB rule that allows unauthenticated writes to `/devices/{deviceId}/live`. For anything beyond personal use: pin the Firebase root CA (`tlsClient.setCACert(...)`/`setInsecure` removal), and add auth/App Check to the RTDB rule.
- The setup hotspot password is fixed in firmware (`pulseguard123`). Change it before deploying in a shared space.
- Home Wi-Fi credentials live only in the ESP32's NVS (Preferences namespace `pulseguard`), never in source or Serial logs.

---

## Troubleshooting

Serial Monitor at **115200 baud** (`USB CDC On Boot: Enabled`) prints:

- `[boot] reset reason: poweron|BROWNOUT|PANIC|task-watchdog|...` — tells you whether the board booted normally or reset because of power or a crash.
- `[i2c] probe SDA=GPIO9 SCL=GPIO8: ACK at 0x3C 0x57 0x68` (or `no device ACKed (check 3V3, GND, wiring)`) — only the expected addresses are probed: `0x3C`/`0x3D` OLED, `0x57` MAX30100, `0x68`/`0x69` MPU6050.
- `[sensor] SSD1306=... MAX30100=... MPU6050=...` — printed at boot, whenever the state changes, and every ~12 s while something is missing. States: `ready`, `no-ack` (wiring/power/address), `begin-failed`/`init-failed` (chip ACKs but init failed, e.g. a MAX30102 instead of MAX30100 or an unsupported MPU `WHO_AM_I`), `at-0x3D` / `at-0x69` (device ACKs on the alternate address). `MPU6050=init-failed (WHO_AM_I=0x70)` shows the raw ID register for clone diagnosis; IDs `0x68` and `0x70`–`0x74` are accepted.
- `[portal] softAPConfig=ok softAP=ok tx=34 ip=192.168.4.1` and `[portal] alive: mode=AP_STA ap='PulseGuard-Setup' ip=192.168.4.1 stations=0 tx=34 heap=...` — `tx=34` is `WIFI_POWER_8_5dBm`. The alive line prints every 10 s while the hotspot is open. If it stops and `[boot]` repeats, the board is resetting (check `[boot] reset reason`; `usb` is a reset from the USB host/re-opening Serial Monitor, not a crash).
- `[wifi] saved network 'SSID' failed (status=6): ...` — the saved network did not connect before the 15 s boot timeout; the portal opens for re-entering credentials. `status=6` is `WL_DISCONNECTED` (timeout/wrong password), `1` is `WL_NO_SSID_AVAIL`, `4` is `WL_CONNECT_FAILED`.
- `[pox] hr=72.4 spo2=97 redBias=... sec=8 samples=3/3 avg=0/0` — printed every ~5 s while the MAX30100 is ready. `hr`/`spo2` are the library's current raw outputs, `redBias` its red LED current bias, `sec` the current window second (0–20), `samples` the valid HR/SpO2 samples collected so far after warm-up, and `avg` the last completed medians. When a window completes, `[vitals] window done: HR=... (n/15 valid), SpO2=... (m/15 valid) -> upload due` is printed and the snapshot is uploaded on the next loop; a successful upload prints `[http] published #... ok`.

| Symptom | Checks |
| --- | --- |
| OLED stays blank | Check Serial for `[sensor] SSD1306=...` and `[i2c] probe`: `no-ack` means the bus/wiring/power is wrong (3.3 V + GND, SDA on GPIO9, SCL on GPIO8); `at-0x3D` means the OLED uses address `0x3D`; `begin-failed` means it ACKs but the controller is not a working SSD1306. The sketch retries OLED init every 3 s. |
| `POX:--` / `HR 0` with `heartRateValid:false` | Wait for a complete window (~20 s after boot/online upload, ~25 s total); `--` is expected until at least 5 valid samples exist. Check `[sensor] MAX30100=...`: `no-ack` = 3.3 V / wiring / address `0x57`; `begin-failed` = something ACKs at `0x57` but `pox.begin()` failed (common with a **MAX30102** module, which the MAX30100 library does not support). Check `[pox]` lines: raw `hr=0.0 spo2=0` means the library is not finding a pulse/SpO2 (sensor contact, finger placement, IR LED strength — try `MAX30100_LED_CURR_24MA` for `POX_IR_LED_CURRENT`, then a standalone sketch with continuous `pox.update()` and no Wi-Fi/OLED); raw values present but `window done` shows `<5/15 valid` means the reading keeps dropping out during the quiet window. Also make sure the legacy `MAX30100` library is not installed. |
| `MPU:--` / accel & gyro stay 0 | Check `[sensor] MPU6050=...`: `no-ack` = power/wiring; `at-0x69` = tie `AD0` to GND for `0x68`; `init-failed` = ACKed but init/WHO_AM_I failed — the log includes `(WHO_AM_I=0x..)`; `0x70`–`0x74` (MPU6500/MPU9250 clones) are accepted, `0x68` is a genuine MPU6050. All-zero reads mark it failed after ~1 s and retry init. |
| `PulseGuard-Setup` does not appear | The hotspot name is **`PulseGuard-Setup`** (not just `PulseGuard`), password `pulseguard123`. It opens after the saved network fails (15 s timeout at boot, faster on explicit `WL_NO_SSID_AVAIL`/`WL_CONNECT_FAILED`) or when forced (hold GPIO10 to GND while powering on for ~1.5 s). If Serial shows `[portal] alive` with `tx=34` but no phone sees the AP, check that `applyWifiTxPower()` is in the build (8.5 dBm fixes the SuperMini antenna issue) and check `[boot] reset reason` (`BROWNOUT` = weak USB/power; `PANIC` = crash — report the backtrace; `usb` = USB host reset). |
| Phone can't open the portal | Stay connected to `PulseGuard-Setup` (password `pulseguard123`) and browse to `http://192.168.4.1/`. |
| Portal shows "Network not found" | The network must be 2.4 GHz and broadcasting; confirm the SSID spelling. 5 GHz-only networks are invisible to the ESP32-C3. |
| Portal shows "Check the Wi-Fi password" / timeout | Re-enter the password (8–63 chars, or blank for open networks). The portal stays available for retry. |
| Device joins Wi-Fi but dashboard stays offline | Run all three local pieces: PostgreSQL (`scripts\pg-start.cmd`), Next.js server, and the worker (`npm run worker`). The dashboard reads the worker-published sanitized projection, not `/devices/.../live` directly. Keep in mind the device only uploads once per ~20 s (plus an immediate online snapshot after reconnect) and the watchdog marks it offline after 60 s of no received telemetry. If uploads fail, check Serial for `[http] publish ... failed`, RTDB rules, that `PG_DEVICE_ID` matches backend `DEVICE_ID`, and internet access. `401`/`403` means rules/auth; negative codes mean TLS/connect/timeout errors (try disabling `http.setReuse(true)` if the first upload after a 20 s idle interval fails and the retry succeeds). |
| `updatedAt` looks like an object or is missing | The raw PUT body sends `{"updatedAt":{".sv":"timestamp"}}`; RTDB resolves it on write, so reading the device node must show a plain number. If the Admin SDK/worker ever sees an object (for example a proxy rejected server-value resolution), `telemetrySchema` rejects the whole payload. NTP sync is not required for `updatedAt` (it only controls the OLED `NTP` indicator). |
| Upload fails / program too large | Select a larger app partition scheme, or flash without NVS erase to keep saved credentials. |
| SOS fires immediately at boot | Make sure GPIO10 is not shorted to GND at boot. The debouncer initializes to the boot pin level so holding the button through boot does not create a press edge, but a stuck-low pin looks pressed after release. |

---

## Testing with the backend

1. Start the local stack in separate terminals:
   ```powershell
   scripts\pg-start.cmd
   npm run start -- --port 3100
   npm run worker
   ```
2. Power the ESP32-C3 (or hold GPIO10 ~1.5 s to force setup), connect it to your 2.4 GHz Wi-Fi through the `PulseGuard-Setup` portal.
3. Confirm in order:
   - Serial log: `[portal] saved credentials...`, `[wifi] joining...`, `[net] online ip=...`, then `[http] published #... ok` within a few seconds (the immediate online snapshot) and `[pox]` diagnostics every ~5 s. `[time] NTP synced` is optional and only affects the OLED indicator.
   - Worker log: telemetry accepted for `esp32-living-room`; `/public/hamim-home/live` shows the sanitized projection (`online:true`, fresh `updatedAt`) within a few seconds of the device joining. The public projection intentionally omits `gyroMagnitude`; the worker still stores gyro in PostgreSQL.
   - Dashboard `http://localhost:3100/dashboard` (sign in as `hamim@pulseguard.local` / `pulseguard`) shows the device online and live vitals.
   - Place a finger still on the MAX30100 (IR 11 mA), stay quiet for one 20 s window → `[vitals] window done` with valid samples, `[http] published #... ok`, then valid HR/SpO2 on the OLED and dashboard. Expect `[pox] hr`/`spo2` to rise first; readings may take a full window (up to ~25 s after boot) to appear.
   - Press the SOS button → OLED `SOS:PEND` briefly, immediate publish, worker raises a **button** alert; acknowledge/resolve it from the dashboard. The follow-up `buttonPressed:false` snapshot is sent right after the `true` snapshot is acknowledged.
   - Shake or tap the sensor hard enough to exceed 0.8 g dynamic (e.g. a firm tap / free-fall onto a soft surface; fall alert threshold defaults to 2.2 g) → immediate `movementState:"impact"` snapshot; worker raises a **fall** alert if the peak crosses the device threshold.
   - Unplug the router or power off the device for >60 s → the watchdog publishes `online:false` and an **offline** alert after ~60–65 s; after power returns the device reconnects, publishes online immediately, and the worker auto-resolves the offline alert on the next sample. While Wi-Fi is lost, the OLED shows offline retry and the portal reopens after ~30 s.
4. Without hardware, `npm run sim:device -- --scenario normal|fall|sos|tachy|hypoxia` writes the same RTDB shape.

---

## Files

- `pulseguard_esp32c3/pulseguard_esp32c3.ino` — the firmware sketch.
- `lib/contracts.ts` — `telemetrySchema` / `normalizeTelemetry` validation of the emitted JSON.
- `database.rules.json` — RTDB rules allowing writes to `/devices/{id}/live`.
- `docs/CONTRACTS.md` §1.1 — device payload contract.
