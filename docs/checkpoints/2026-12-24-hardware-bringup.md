# 2026-12-24 — ESP32-C3 hardware bring-up

## Goal
Get the flashed ESP32-C3 SuperMini firmware working on real hardware: OLED, MAX30100, MPU6050, the `PulseGuard-Setup` captive portal, and live Wi-Fi/telemetry.

## Decisions / findings
- **Actual working I2C pins:** `PIN_SDA=9`, `PIN_SCL=8` in the sketch and on the wired board. Earlier docs/comments/probe text said `SDA=GPIO8, SCL=GPIO9`; corrected docs and probe output to GPIO9/GPIO8. I2C ACKs at `0x3C` (SSD1306), `0x57` (MAX30100), `0x68` (MPU). Do not swap the pin constants without rewiring.
- **SuperMini AP invisibility fix:** some C3 SuperMini boards have a poorly matched antenna; full TX power makes the SoftAP invisible and stalls STA auth. Added `WIFI_TX_POWER = WIFI_POWER_8_5dBm` and `applyWifiTxPower()` after mode switch, `WiFi.begin`, and `softAP`; logs show `tx=34`. After flashing, a Windows Wi-Fi scan saw `PulseGuard-Setup` at 79% on channel 1.
- **MPU6050 clone:** module ACKs at `0x68` but `WHO_AM_I` (reg 0x75) is `0x70` (MPU6500/MPU9250 family), so Electronic Cats `testConnection()` returned false. `tryInitMpu()` now accepts raw IDs `0x68` and `0x70`–`0x74` and logs `[sensor] MPU6050-compatible WHO_AM_I=0x70 accepted` before normal init. Serial showed no all-zero fallback over 45 s → live accel/gyro reads.
- **SSD1306/MAX30100:** both initialize and stay ready on hardware; MAX30100 IR LED current is 11 mA.
- **Saved Wi-Fi:** NVS still holds `FAHIM`; it times out at boot with `status=6` (`WL_DISCONNECTED`). `FAHIM` is visible from the PC at 2.4 GHz/ch 6/92%, so re-enter its password through the portal (never store creds in source/docs). `PulseGuard-Setup` is `PulseGuard-Setup` / `pulseguard123`, not `PulseGuard`.
- **Reset reason `usb` (11)** observed when the USB host opens the port — normal USB-Serial/JTAG reset, not a crash.

## Files changed
- `firmware/pulseguard_esp32c3/pulseguard_esp32c3.ino` — TX power cap, MPU WHO_AM_I diagnostics + clone ID support, dynamic I2C pin probe log, saved-network failure log, portal tx logging; header pins corrected.
- `firmware/README.md` — corrected wiring table/pins, documented TX power cap, MPU clone support, new serial diagnostics and troubleshooting.
- `docs/HANDOFF.md`, `docs/STATUS/codex.md` — bring-up status and hardware evidence.
- `docs/checkpoints/2026-12-24-hardware-bringup.md` — this file.

## Verification evidence
- Compile (`arduino-cli` bundled in Arduino IDE, FQBN `esp32:esp32:esp32c3:UploadSpeed=115200,CDCOnBoot=cdc,CPUFreq=160,FlashFreq=80,FlashMode=qio,FlashSize=4M,PartitionScheme=default,DebugLevel=none,EraseFlash=none,JTAGAdapter=default,ZigbeeMode=default`): exit 0, 1,231,263 bytes (93% flash), 40,416 bytes (12% RAM); ~42 s incremental.
- Upload to COM5: exit 0 (esptool verified hashes). Build dir: `C:\Users\hamim\AppData\Local\Temp\opencode\pg-fw-build-fqbn-check`.
- Serial after flash: `[sensor] SSD1306 ready`, `[sensor] MAX30100 ready`, `[sensor] MPU6050-compatible WHO_AM_I=0x70 accepted`, `[sensor] MPU6050 ready`; `[wifi] saved network 'FAHIM' failed (status=6)`; `[portal] softAPConfig=ok softAP=ok tx=34 ip=192.168.4.1`; `[portal] alive: mode=AP_STA ap='PulseGuard-Setup' ip=192.168.4.1 stations=0 tx=34 heap=183580` every 10 s.
- `netsh wlan show networks mode=bssid`: SSID 8 `PulseGuard-Setup`, WPA2-Personal, channel 1, signal 79%, BSSID `a4:cb:8f:22:25:f9`; SSID 9 `FAHIM`, 2.4 GHz, channel 6, signal 92%.

## Open items / next step
1. On a phone/laptop, join `PulseGuard-Setup` (`pulseguard123`), open `http://192.168.4.1/` (or let captive redirect), choose `FAHIM`, enter its password, Save & connect. Confirm Serial shows portal join + `[net] ... -> online` (or capture failure status/reason).
2. Verify OLED contents in portal/online states, MAX30100 HR/SpO2 on a finger, MPU orientation/motion values, GPIO10 SOS edge, impact latch, and HTTP PUT to RTDB → worker → dashboard.
3. Update `firmware/README.md`, `docs/HANDOFF.md`, `docs/STATUS/codex.md` with those results; run live stack (`scripts\pg-start.cmd`, server `:3100`, `npm run worker`) for end-to-end verification.
