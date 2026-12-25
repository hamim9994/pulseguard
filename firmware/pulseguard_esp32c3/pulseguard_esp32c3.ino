/*
 * PulseGuard - ESP32-C3 SuperMini wearable firmware
 * -------------------------------------------------
 * Hardware (shared 3.3 V I2C bus, 100 kHz):
 *   SDA  -> GPIO9
 *   SCL  -> GPIO8
 *   SSD1306 0.96" 128x64 OLED  addr 0x3C  (status display)
 *   MAX30100 pulse oximeter    addr 0x57  (PulseOximeter library, IR LED 11 mA)
 *   MPU6050 accel / gyro       addr 0x68  (accel +/-2 g, gyro +/-250 deg/s)
 *   SOS pushbutton: GPIO10 -> GND (INPUT_PULLUP, active LOW)
 *
 * Behaviour:
 *   - First boot with no saved Wi-Fi opens the self-hosted setup hotspot
 *     "PulseGuard-Setup" / "pulseguard123" with a captive portal at 192.168.4.1.
 *   - Holding the SOS button for ~1.5 s while powering on forces the portal.
 *   - Saved credentials live in NVS (Preferences namespace "pulseguard");
 *     the portal saves new credentials without reflashing.
 *   - Normal boot joins the saved 2.4 GHz network. If Wi-Fi is lost at runtime
 *     the device keeps sampling, retries, and reopens the portal after ~30 s.
 *   - Vitals are measured over a quiet 20 s window (5 s warm-up, median of
 *     valid 1 Hz samples) and published once per window; SOS press edges and
 *     impacts still publish immediately. Firebase RTDB endpoint:
 *       https://heartrealtime-default-rtdb.firebaseio.com/devices/esp32-living-room/live.json
 *     using an HTTPS PUT with keep-alive. Payload fields match
 *     lib/contracts.ts telemetrySchema / normalizeTelemetry.
 *
 * Libraries (Arduino IDE Library Manager - install these exact entries):
 *   "MAX30100_milan" by OXullo Intersecans / Gabriel Milan (1.3.0) - NOT legacy "MAX30100"
 *   "MPU6050" by Electronic Cats (1.4.5) - published I2Cdevlib fork, bundles I2Cdev;
 *     NOT "Adafruit MPU6050", "MPU6050_light", "MPU6050_tockn" or lowercase "mpu6050"
 *   "Adafruit SSD1306" 2.5.18 + dependencies "Adafruit GFX Library" 2.0.1 and "Adafruit BusIO" 1.17.4
 *   ESP32 Arduino core 3.3.12 (Boards Manager: esp32 by Espressif Systems), board "ESP32C3 Dev Module"
 *
 * No Wi-Fi credentials or service account secrets are stored in this file.
 * TLS uses setInsecure() for this prototype; see firmware/README.md.
 */

#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <MAX30100_PulseOximeter.h>
#include <MPU6050.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include <algorithm>
#include <vector>

/* ==========================================================================
 * Configuration
 * ========================================================================== */

#define PG_DEVICE_ID "esp32-living-room"
#define PG_RTDB_HOST "heartrealtime-default-rtdb.firebaseio.com"

static const char *RTDB_URL = "https://" PG_RTDB_HOST "/devices/" PG_DEVICE_ID "/live.json";

static const int PIN_SDA = 9;
static const int PIN_SCL = 8;
static const int PIN_BUTTON = 10;  // to GND, active LOW, internal pull-up

static const uint8_t OLED_ADDR = 0x3C;
static const uint8_t MPU_ADDR = 0x68;
static const int SCREEN_W = 128;
static const int SCREEN_H = 64;

static const uint32_t I2C_CLOCK_HZ = 100000;
static const uint16_t I2C_TIMEOUT_MS = 50;

static const char *AP_SSID = "PulseGuard-Setup";
static const char *AP_PASS = "pulseguard123";
static const IPAddress AP_IP(192, 168, 4, 1);
static const IPAddress AP_GATEWAY(192, 168, 4, 1);
static const IPAddress AP_SUBNET(255, 255, 255, 0);
// Some ESP32-C3 SuperMini boards have a poorly matched onboard antenna: at
// full TX power the SoftAP beacon can be invisible to phones and STA auth can
// stall. 8.5 dBm is reliable on those boards and still plenty for a phone next
// to the device or a home router.
static const wifi_power_t WIFI_TX_POWER = WIFI_POWER_8_5dBm;

static const char *NVS_NAMESPACE = "pulseguard";
static const char *NVS_KEY_SSID = "ssid";
static const char *NVS_KEY_PASS = "pass";

static const uint32_t SENSOR_RETRY_MS = 3000;
static const uint32_t MPU_SAMPLE_MS = 20;
static const uint8_t MPU_ZERO_FAIL_SAMPLES = 50;  // ~1 s of all-zero reads -> retry init
static const uint32_t BUTTON_DEBOUNCE_MS = 45;

static const uint32_t FORCE_PORTAL_HOLD_MS = 1500;
static const uint32_t BOOT_WIFI_TIMEOUT_MS = 15000;
static const uint32_t PORTAL_JOIN_TIMEOUT_MS = 18000;
static const uint32_t WIFI_STATUS_GRACE_MS = 400;
static const uint32_t WIFI_ERROR_SETTLE_MS = 1200;
static const uint32_t PORTAL_CLOSE_DELAY_MS = 1600;
static const uint32_t RUNTIME_PORTAL_AFTER_MS = 30000;
static const uint32_t RECONNECT_ATTEMPT_TIMEOUT_MS = 12000;
static const uint32_t RECONNECT_RETRY_MS = 8000;
static const uint32_t PORTAL_BG_ATTEMPT_TIMEOUT_MS = 12000;
static const uint32_t PORTAL_BG_RETRY_MS = 8000;

static const uint32_t PUBLISH_RETRY_MS = 5000;
static const uint32_t MEASURE_WINDOW_SEC = 20;
static const uint32_t MEASURE_WARMUP_SEC = 5;
static const uint32_t MEASURE_SAMPLE_INTERVAL_MS = 1000;
static const uint32_t MEASURE_MIN_SAMPLES = 5;
static const uint32_t POX_DIAG_INTERVAL_MS = 5000;
static const LEDCurrent POX_IR_LED_CURRENT = MAX30100_LED_CURR_11MA;
static const uint32_t IMPACT_RETRIGGER_MS = 800;
static const uint32_t OLED_REFRESH_MS = 500;
static const uint32_t NTP_RESYNC_MS = 60000;

static const uint32_t HTTP_CONNECT_TIMEOUT_MS = 5000;
static const uint32_t HTTP_READ_TIMEOUT_MS = 7000;
static const uint32_t TLS_HANDSHAKE_TIMEOUT_S = 6;

// Movement classification thresholds (dynamic g, deg/s).
static const float ACCEL_IMPACT_ONLY_G = 0.8f;
static const float ACCEL_IMPACT_WITH_GYRO_G = 0.4f;
static const float GYRO_IMPACT_DPS = 90.0f;
static const float ACCEL_MOTION_G = 0.25f;
static const float GYRO_MOTION_DPS = 35.0f;

static const float ACCEL_FS_2G_LSB = 16384.0f;  // MPU6050 +/-2 g
static const float GYRO_FS_250_LSB = 131.0f;    // MPU6050 +/-250 deg/s
static const float ACCEL_MAX_G = 64.0f;
static const float GYRO_MAX_DPS = 8000.0f;

// Telemetry sanity limits matching lib/contracts.ts telemetrySchema.
static const int HEART_RATE_MIN_VALID = 30;
static const int HEART_RATE_MAX_VALID = 220;
static const int SPO2_MIN_VALID = 50;
static const int SPO2_MAX_VALID = 100;

enum NetState : uint8_t {
  NET_BOOT = 0,
  NET_CONNECTING_SAVED,
  NET_ONLINE,
  NET_RECONNECTING,
  NET_PORTAL,
  NET_PORTAL_JOINING,
  NET_PORTAL_CLOSING
};

/* ==========================================================================
 * Objects
 * ========================================================================== */

Preferences prefs;
WebServer server(80);
DNSServer dnsServer;
Adafruit_SSD1306 display(SCREEN_W, SCREEN_H, &Wire, -1, 400000, 100000);
PulseOximeter pox;
MPU6050 mpu(MPU_ADDR, &Wire);
WiFiClientSecure tlsClient;
HTTPClient http;

/* ==========================================================================
 * State
 * ========================================================================== */

// Sensors and live motion values.
bool poxReady = false;
bool mpuReady = false;
bool oledReady = false;
float liveAccelDyn = 0.0f;
float liveGyroDps = 0.0f;
const char *liveMovement = "steady";
uint8_t mpuZeroStreak = 0;
uint32_t lastMpuSampleMs = 0;
uint32_t lastMpuLogMs = 0;
uint32_t lastPoxFifoCheckMs = 0;
uint32_t lastSensorInitAttemptMs = 0;

// Button and latches.
bool buttonRaw = false;
bool buttonStable = false;
uint32_t buttonRawChangedAt = 0;
bool buttonPressPending = false;
bool lastSentButton = false;
bool impactLatched = false;
float impactPeakAccel = 0.0f;
float impactPeakGyro = 0.0f;
uint32_t lastImpactTriggerMs = 0;

// Publish scheduling.
bool immediatePublish = false;
uint32_t nextAttemptAt = 0;
uint32_t txSeq = 0;
uint32_t publishOkTotal = 0;
uint32_t publishFailTotal = 0;
int lastHttpCode = 0;
bool lastPublishOk = false;
uint32_t lastPublishDoneMs = 0;
bool httpClientStarted = false;

// Vitals measurement window. HTTP/TLS is blocked during a publish, and the
// MAX30100 FIFO only holds 160 ms of samples at 100 Hz, so keep the bus quiet
// while collecting beats and upload the window median instead of polling HTTP.
bool uploadDue = false;
uint8_t measureSec = 0;
uint32_t lastMeasureSampleMs = 0;
int avgHr = 0;
int avgSp = 0;
std::vector<int> hrWindow;
std::vector<int> spWindow;
uint32_t lastPoxDiagMs = 0;

// Time.
bool ntpSynced = false;
uint32_t lastNtpConfigMs = 0;

// Networking / portal.
NetState netState = NET_BOOT;
uint32_t stateEnteredAt = 0;
String cfgSsid = "";
String cfgPass = "";
bool haveSavedCreds = false;
bool portalOpen = false;
bool portalAutoClose = false;
String portalMessage = "";
bool reconnectAttemptActive = false;
uint32_t nextReconnectAttemptAt = 0;
uint32_t offlineSince = 0;
bool bgAttemptActive = false;
uint32_t nextBgAttemptAt = 0;
uint32_t wifiAttemptStartedAt = 0;
bool failStatusActive = false;
uint32_t failStatusSince = 0;

// OLED.
bool oledDirty = true;
uint32_t lastOledRefreshMs = 0;

// Serial diagnostics (probe results and portal heartbeat; not part of the payload).
uint8_t i2cProbeAddrs[8];
uint8_t i2cProbeCount = 0;
uint32_t lastSensorDiagSig = 0;
uint32_t lastSensorDiagLogMs = 0;
bool sensorDiagValid = false;
uint32_t lastPortalHeartbeatMs = 0;
uint8_t mpuWhoAmI = 0;
bool mpuWhoAmIValid = false;

/* ==========================================================================
 * Forward declarations (keeps ordering easy to read in the Arduino IDE)
 * ========================================================================== */

void setNetState(NetState next, uint32_t now);
void openPortal(bool autoClose, const String &message, uint32_t now);
void enterOnline(uint32_t now);
void enterReconnecting(uint32_t now);
void enterPortalClosing(const String &ssid, uint32_t now);
void finishPortalClose(uint32_t now);
void serviceNetworking(uint32_t now);
void beginNtpSync();
void serviceTime(uint32_t now);
void serviceSensors(uint32_t now);
void serviceMeasure(uint32_t now);
void restartMeasureWindow(uint32_t now);
void servicePublish(uint32_t now);
void serviceOled(uint32_t now);

/* ==========================================================================
 * Small helpers
 * ========================================================================== */

bool elapsed(uint32_t now, uint32_t since, uint32_t interval) {
  return (uint32_t)(now - since) >= interval;
}

bool reached(uint32_t now, uint32_t target) {
  return (int32_t)(now - target) >= 0;
}

const char *resetReasonName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "poweron";
    case ESP_RST_EXT: return "external-pin";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "interrupt-watchdog";
    case ESP_RST_TASK_WDT: return "task-watchdog";
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_DEEPSLEEP: return "deepsleep";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_SDIO: return "sdio";
    case ESP_RST_USB: return "usb";
    case ESP_RST_JTAG: return "jtag";
    case ESP_RST_EFUSE: return "efuse";
    case ESP_RST_PWR_GLITCH: return "power-glitch";
    case ESP_RST_CPU_LOCKUP: return "cpu-lockup";
    default: return "unknown";
  }
}

const char *wifiModeName() {
  switch (WiFi.getMode()) {
    case WIFI_OFF: return "OFF";
    case WIFI_STA: return "STA";
    case WIFI_AP: return "AP";
    case WIFI_AP_STA: return "AP_STA";
    default: return "?";
  }
}

const char *classifyMovement(float accelG, float gyroDps) {
  if (accelG >= ACCEL_IMPACT_ONLY_G || (accelG >= ACCEL_IMPACT_WITH_GYRO_G && gyroDps >= GYRO_IMPACT_DPS)) {
    return "impact";
  }
  if (accelG > ACCEL_MOTION_G || gyroDps > GYRO_MOTION_DPS) {
    return "motion";
  }
  return "steady";
}

// Clamped values for the JSON payload.
long scaleAccelMilli(float v) {
  if (!isfinite(v) || v < 0.0f) v = 0.0f;
  if (v > ACCEL_MAX_G) v = ACCEL_MAX_G;
  long m = (long)lroundf(v * 1000.0f);
  if (m < 0) m = 0;
  if (m > 64000) m = 64000;
  return m;
}

long scaleGyroCenti(float v) {
  if (!isfinite(v) || v < 0.0f) v = 0.0f;
  if (v > GYRO_MAX_DPS) v = GYRO_MAX_DPS;
  long c = (long)lroundf(v * 100.0f);
  if (c < 0) c = 0;
  if (c > 800000) c = 800000;
  return c;
}

long scaleAccelCenti(float v) {
  if (!isfinite(v) || v < 0.0f) v = 0.0f;
  if (v > ACCEL_MAX_G) v = ACCEL_MAX_G;
  long c = (long)lroundf(v * 100.0f);
  if (c < 0) c = 0;
  if (c > 6400) c = 6400;
  return c;
}

long scaleGyroDeci(float v) {
  if (!isfinite(v) || v < 0.0f) v = 0.0f;
  if (v > GYRO_MAX_DPS) v = GYRO_MAX_DPS;
  long d = (long)lroundf(v * 10.0f);
  if (d < 0) d = 0;
  if (d > 80000) d = 80000;
  return d;
}

// Heart rate and SpO2 outputs are clamped to the contract ranges.
// Values come from the completed measurement window median (avgHr/avgSp);
// validity requires the MAX30100 and a plausible reading; invalid -> 0 + false.
void computeVitals(int &hr, bool &hrValid, int &spo2, bool &spo2Valid) {
  hr = 0;
  hrValid = false;
  spo2 = 0;
  spo2Valid = false;
  if (!poxReady) return;

  if (avgHr >= HEART_RATE_MIN_VALID && avgHr <= HEART_RATE_MAX_VALID) {
    hr = avgHr;
    hrValid = true;
  }
  if (avgSp >= SPO2_MIN_VALID && avgSp <= SPO2_MAX_VALID) {
    spo2 = avgSp;
    spo2Valid = true;
  }
}

int medianOrZero(std::vector<int> &values, size_t minCount) {
  if (values.size() < minCount) return 0;
  std::sort(values.begin(), values.end());
  return values[values.size() / 2];
}

void restartMeasureWindow(uint32_t now) {
  hrWindow.clear();
  spWindow.clear();
  measureSec = 0;
  lastMeasureSampleMs = now;
}

// One sample per second during a quiet 20 s window; ignore the first 5 s so
// the library's DC remover / beat detector settle after boot, reconnect or a
// blocking HTTP publish. After the window, upload the median of valid samples.
void serviceMeasure(uint32_t now) {
  if (!poxReady) return;
  if (!elapsed(now, lastMeasureSampleMs, MEASURE_SAMPLE_INTERVAL_MS)) return;
  lastMeasureSampleMs = now;
  measureSec++;

  if (measureSec > MEASURE_WARMUP_SEC) {
    float r = pox.getHeartRate();
    if (isfinite(r) && r >= (float)HEART_RATE_MIN_VALID && r <= (float)HEART_RATE_MAX_VALID) {
      hrWindow.push_back((int)lroundf(r));
    }
    uint8_t s = pox.getSpO2();
    if (s >= SPO2_MIN_VALID && s <= SPO2_MAX_VALID) {
      spWindow.push_back((int)s);
    }
  }

  if (measureSec >= MEASURE_WINDOW_SEC) {
    size_t hrCount = hrWindow.size();
    size_t spCount = spWindow.size();
    avgHr = medianOrZero(hrWindow, MEASURE_MIN_SAMPLES);
    avgSp = medianOrZero(spWindow, MEASURE_MIN_SAMPLES);
    uploadDue = true;
    Serial.printf("[vitals] window done: HR=%d (%u/%u valid), SpO2=%d (%u/%u valid) -> upload due\n",
                  avgHr, (unsigned)hrCount, (unsigned)(MEASURE_WINDOW_SEC - MEASURE_WARMUP_SEC),
                  avgSp, (unsigned)spCount, (unsigned)(MEASURE_WINDOW_SEC - MEASURE_WARMUP_SEC));
    restartMeasureWindow(now);
  }
}

const char *sosLabel() {
  if (buttonPressPending) return "PEND";
  if (lastSentButton) return "SENT";
  return "OK";
}

const char *netStateName(NetState s) {
  switch (s) {
    case NET_BOOT: return "boot";
    case NET_CONNECTING_SAVED: return "connecting_saved";
    case NET_ONLINE: return "online";
    case NET_RECONNECTING: return "reconnecting";
    case NET_PORTAL: return "portal";
    case NET_PORTAL_JOINING: return "portal_joining";
    case NET_PORTAL_CLOSING: return "portal_closing";
    default: return "?";
  }
}

/* ==========================================================================
 * Time / NTP
 * ========================================================================== */

void beginNtpSync() {
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  lastNtpConfigMs = millis();
  Serial.println("[time] NTP sync requested");
}

void serviceTime(uint32_t now) {
  if (netState != NET_ONLINE || ntpSynced) return;
  time_t t = time(nullptr);
  if (t >= 1700000000) {
    ntpSynced = true;
    Serial.printf("[time] NTP synced: %lld\n", (long long)t);
    oledDirty = true;
    return;
  }
  if (elapsed(now, lastNtpConfigMs, NTP_RESYNC_MS)) {
    beginNtpSync();
  }
}

/* ==========================================================================
 * Networking state machine
 * ========================================================================== */

void setNetState(NetState next, uint32_t now) {
  if (netState != next) {
    Serial.printf("[net] %s -> %s\n", netStateName(netState), netStateName(next));
  }
  netState = next;
  stateEnteredAt = now;
  oledDirty = true;
}

void applyWifiTxPower() {
  WiFi.setTxPower(WIFI_TX_POWER);
}

void startWifiAttempt(const String &ssid, const String &pass, uint32_t now) {
  WiFi.disconnect(false, false, 0);
  delay(1);
  WiFi.begin(ssid.c_str(), pass.c_str());
  applyWifiTxPower();
  wifiAttemptStartedAt = now;
  failStatusActive = false;
  failStatusSince = 0;
  Serial.printf("[wifi] joining '%s' (2.4 GHz, tx=%d dBm-code)\n", ssid.c_str(), (int)WiFi.getTxPower());
}

// Returns true once the attempt has definitely failed (error status or timeout).
bool wifiAttemptFailed(uint32_t now, wl_status_t st, uint32_t timeoutMs, String *reasonOut) {
  if (!elapsed(now, wifiAttemptStartedAt, WIFI_STATUS_GRACE_MS)) return false;

  if (st == WL_CONNECT_FAILED || st == WL_NO_SSID_AVAIL) {
    if (!failStatusActive) {
      failStatusActive = true;
      failStatusSince = now;
    }
    if (elapsed(now, failStatusSince, WIFI_ERROR_SETTLE_MS)) {
      if (reasonOut) {
        if (st == WL_NO_SSID_AVAIL) {
          *reasonOut = "Network not found. Check the SSID and use a 2.4 GHz network.";
        } else {
          *reasonOut = "Could not connect. Check the Wi-Fi password.";
        }
      }
      return true;
    }
  } else {
    failStatusActive = false;
  }

  if (elapsed(now, wifiAttemptStartedAt, timeoutMs)) {
    if (reasonOut) {
      *reasonOut = "Connection timed out. Check the password and use a 2.4 GHz network.";
    }
    return true;
  }
  return false;
}

void openPortal(bool autoClose, const String &message, uint32_t now) {
  if (portalOpen) {
    portalAutoClose = autoClose;
    if (message.length() > 0) portalMessage = message;
    return;
  }
  Serial.printf("[portal] opening setup hotspot '%s' (autoClose=%s)\n", AP_SSID, autoClose ? "yes" : "no");

  reconnectAttemptActive = false;
  bgAttemptActive = false;
  failStatusActive = false;
  WiFi.disconnect(false, false, 0);
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  applyWifiTxPower();

  bool configured = WiFi.softAPConfig(AP_IP, AP_GATEWAY, AP_SUBNET);
  bool started = WiFi.softAP(AP_SSID, AP_PASS, 1, 0, 4);
  applyWifiTxPower();
  Serial.printf("[portal] softAPConfig=%s softAP=%s tx=%d ip=%s\n",
                configured ? "ok" : "fail", started ? "ok" : "fail",
                (int)WiFi.getTxPower(), WiFi.softAPIP().toString().c_str());

  dnsServer.stop();
  dnsServer.start(53, "*", AP_IP);
  server.begin();

  portalOpen = true;
  portalAutoClose = autoClose;
  portalMessage = message;
  nextBgAttemptAt = now + 1500;
  lastPortalHeartbeatMs = millis();
  setNetState(NET_PORTAL, now);
  oledDirty = true;
}

void enterOnline(uint32_t now) {
  portalMessage = "";
  reconnectAttemptActive = false;
  bgAttemptActive = false;
  immediatePublish = true;
  nextAttemptAt = now;
  setNetState(NET_ONLINE, now);
  if (!ntpSynced) beginNtpSync();
  Serial.printf("[net] online ip=%s rssi=%d dBm\n", WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
  oledDirty = true;
}

void enterReconnecting(uint32_t now) {
  offlineSince = now;
  nextReconnectAttemptAt = now;
  reconnectAttemptActive = false;
  setNetState(NET_RECONNECTING, now);
  Serial.println("[net] Wi-Fi lost, retrying saved network (portal after 30 s)");
  oledDirty = true;
}

void enterPortalClosing(const String &ssid, uint32_t now) {
  portalMessage = String("Connected to ") + ssid;
  setNetState(NET_PORTAL_CLOSING, now);
  Serial.printf("[portal] joined '%s', closing hotspot shortly\n", ssid.c_str());
  oledDirty = true;
}

void finishPortalClose(uint32_t now) {
  (void)now;
  dnsServer.stop();
  server.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  portalOpen = false;
  portalAutoClose = false;
  portalMessage = "";
  bgAttemptActive = false;
  reconnectAttemptActive = false;
  failStatusActive = false;
  Serial.println("[portal] setup hotspot closed");

  uint32_t t = millis();
  if (WiFi.status() == WL_CONNECTED) {
    enterOnline(t);
  } else {
    enterReconnecting(t);
  }
}

void serviceNetworking(uint32_t now) {
  switch (netState) {
    case NET_BOOT:
      break;

    case NET_CONNECTING_SAVED: {
      wl_status_t st = WiFi.status();
      if (st == WL_CONNECTED) {
        enterOnline(now);
        break;
      }
      String reason;
      if (wifiAttemptFailed(now, st, BOOT_WIFI_TIMEOUT_MS, &reason)) {
        Serial.printf("[wifi] saved network '%s' failed (status=%d): %s\n",
                      cfgSsid.c_str(), (int)st, reason.c_str());
        openPortal(false, reason, now);
      }
      break;
    }

    case NET_ONLINE: {
      if (WiFi.status() != WL_CONNECTED) {
        enterReconnecting(now);
      }
      break;
    }

    case NET_RECONNECTING: {
      wl_status_t st = WiFi.status();
      if (st == WL_CONNECTED) {
        enterOnline(now);
        break;
      }
      if (!haveSavedCreds) {
        openPortal(false, "Saved Wi-Fi unavailable. Choose a network below.", now);
        break;
      }

      if (reconnectAttemptActive) {
        if (wifiAttemptFailed(now, st, RECONNECT_ATTEMPT_TIMEOUT_MS, nullptr)) {
          WiFi.disconnect(false, false, 0);
          failStatusActive = false;
          reconnectAttemptActive = false;
          nextReconnectAttemptAt = millis() + RECONNECT_RETRY_MS;
          Serial.printf("[wifi] reconnect attempt failed (status=%d), next in %lu s\n",
                        (int)st, (unsigned long)(RECONNECT_RETRY_MS / 1000));
        }
      } else if (reached(now, nextReconnectAttemptAt)) {
        reconnectAttemptActive = true;
        startWifiAttempt(cfgSsid, cfgPass, now);
      }

      if (elapsed(now, offlineSince, RUNTIME_PORTAL_AFTER_MS)) {
        openPortal(true,
                   "Wi-Fi connection lost. Trying to reconnect; you can also choose a network below.",
                   now);
      }
      break;
    }

    case NET_PORTAL: {
      // A portal opened because Wi-Fi was lost may auto-close when the saved
      // network comes back. A portal opened at boot/hold never auto-closes.
      if (portalAutoClose && haveSavedCreds) {
        wl_status_t st = WiFi.status();
        if (st == WL_CONNECTED) {
          bgAttemptActive = false;
          enterPortalClosing(cfgSsid, now);
          break;
        }
        if (bgAttemptActive) {
          if (wifiAttemptFailed(now, st, PORTAL_BG_ATTEMPT_TIMEOUT_MS, nullptr)) {
            WiFi.disconnect(false, false, 0);
            failStatusActive = false;
            bgAttemptActive = false;
            nextBgAttemptAt = millis() + PORTAL_BG_RETRY_MS;
          }
        } else if (reached(now, nextBgAttemptAt)) {
          bgAttemptActive = true;
          startWifiAttempt(cfgSsid, cfgPass, now);
        }
      }
      break;
    }

    case NET_PORTAL_JOINING: {
      wl_status_t st = WiFi.status();
      if (st == WL_CONNECTED) {
        enterPortalClosing(cfgSsid, now);
        break;
      }
      String reason;
      if (wifiAttemptFailed(now, st, PORTAL_JOIN_TIMEOUT_MS, &reason)) {
        WiFi.disconnect(false, false, 0);
        failStatusActive = false;
        portalMessage = reason;
        Serial.printf("[portal] join failed: %s\n", reason.c_str());
        setNetState(NET_PORTAL, now);
      }
      break;
    }

    case NET_PORTAL_CLOSING: {
      if (elapsed(now, stateEnteredAt, PORTAL_CLOSE_DELAY_MS)) {
        finishPortalClose(now);
      }
      break;
    }
  }
}

/* ==========================================================================
 * Preferences (NVS)
 * ========================================================================== */

bool validSsid(const String &s) {
  return s.length() >= 1 && s.length() <= 32;
}

bool validPass(const String &p) {
  return p.length() == 0 || (p.length() >= 8 && p.length() <= 63);
}

void loadWifiCredentials() {
  cfgSsid = "";
  cfgPass = "";
  haveSavedCreds = false;
  if (!prefs.begin(NVS_NAMESPACE, true)) {
    Serial.println("[nvs] could not open preferences (read)");
    return;
  }
  String s = prefs.getString(NVS_KEY_SSID, String(""));
  String p = prefs.getString(NVS_KEY_PASS, String(""));
  prefs.end();
  if (validSsid(s) && validPass(p)) {
    cfgSsid = s;
    cfgPass = p;
    haveSavedCreds = true;
  }
}

bool saveWifiCredentials(const String &ssid, const String &pass) {
  if (!prefs.begin(NVS_NAMESPACE, false)) {
    Serial.println("[nvs] could not open preferences (write)");
    return false;
  }
  size_t n1 = prefs.putString(NVS_KEY_SSID, ssid);
  size_t n2 = prefs.putString(NVS_KEY_PASS, pass);
  prefs.end();
  return n1 > 0 && (pass.length() == 0 ? true : n2 > 0);
}

/* ==========================================================================
 * Portal HTTP server + captive DNS
 * ========================================================================== */

String jsonEscape(const String &in) {
  String out;
  out.reserve(in.length() + 8);
  for (size_t i = 0; i < in.length(); ++i) {
    unsigned char c = (unsigned char)in[i];
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          snprintf(buf, sizeof(buf), "\\u%04x", (unsigned int)c);
          out += buf;
        } else {
          out += (char)c;
        }
        break;
    }
  }
  return out;
}

void sendJson(int code, const String &body) {
  server.sendHeader("Cache-Control", "no-store");
  server.send(code, "application/json", body);
}

static const char PORTAL_HTML[] PROGMEM = R"PGHTML(<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PulseGuard - Wi-Fi setup</title>
<style>
:root{--canvas:#FAF9F8;--surface:#fff;--border:#E7E3E2;--ink:#181622;--text:#201D25;--muted:#68636D;--inset:#F5F3F2;--ok:#26644C;--okbg:#E8F3ED;--err:#A43A3D;--errbg:#F8EAE9}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:460px;margin:0 auto;padding:22px 16px 36px}
header{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.mark{width:40px;height:40px;border-radius:12px;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;letter-spacing:.5px}
h1{font-size:20px;line-height:1.15;margin:0}
.sub{color:var(--muted);font-size:13px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 1px 2px rgba(24,22,34,.04)}
h2{font-size:12px;margin:0 0 10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.status{display:flex;align-items:flex-start;gap:10px}
.dot{width:10px;height:10px;border-radius:50%;background:#B9B3B0;margin-top:6px;flex:0 0 auto}
.dot.ok{background:var(--ok)}.dot.busy{background:#B57A2E}.dot.err{background:var(--err)}
#statusTitle{font-weight:600}
#statusMsg{color:var(--muted);font-size:13px;overflow-wrap:anywhere}
.pill{display:inline-block;background:var(--inset);border:1px solid var(--border);border-radius:999px;padding:2px 9px;font-size:12px;color:var(--muted);margin-top:6px}
label{display:block;font-size:13px;font-weight:600;margin:12px 0 5px}
input{width:100%;padding:11px 12px;border:1px solid var(--border);border-radius:10px;background:var(--inset);font-size:16px;color:var(--text);outline:none}
input:focus{border-color:var(--ink);background:#fff}
button{font:inherit;cursor:pointer}
.btn{width:100%;border:0;border-radius:10px;padding:12px 14px;background:var(--ink);color:#fff;font-weight:600;font-size:15px;margin-top:14px}
.btn:disabled{opacity:.55;cursor:default}
.btn.ghost{background:var(--inset);color:var(--text);border:1px solid var(--border);font-weight:500;padding:8px 12px;width:auto;margin:0;font-size:13px}
.row{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.list{display:flex;flex-direction:column;gap:6px;max-height:230px;overflow:auto;margin-top:4px}
.net{display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;text-align:left;border:1px solid var(--border);background:#fff;border-radius:10px;padding:9px 11px;color:var(--text)}
.net:hover,.net.sel{border-color:var(--ink);background:var(--inset)}
.net .nm{font-weight:500;overflow-wrap:anywhere}
.net .mt{color:var(--muted);font-size:12px;white-space:nowrap}
.empty{color:var(--muted);font-size:13px;padding:6px 2px}
.msg{display:none;border-radius:10px;padding:9px 11px;font-size:13px;margin-top:12px;overflow-wrap:anywhere}
.msg.err{display:block;background:var(--errbg);color:var(--err);border:1px solid #EBC7C7}
.msg.ok{display:block;background:var(--okbg);color:var(--ok);border:1px solid #C4E0D1}
.note{color:var(--muted);font-size:12px;margin-top:8px}
.hot{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;font-size:13px;margin:0}
.hot dt{color:var(--muted)}.hot dd{margin:0;font-weight:500;overflow-wrap:anywhere}
.hide{display:none}
</style>
</head>
<body>
<div class="wrap">
<header>
<div class="mark">PG</div>
<div><h1>PulseGuard</h1><div class="sub">ESP32-C3 Wi-Fi setup (2.4 GHz only)</div></div>
</header>

<div class="card">
<div class="status"><span id="dot" class="dot"></span><div style="flex:1">
<div id="statusTitle">Checking device status...</div>
<div id="statusMsg"></div>
<div id="statusPill" class="pill hide"></div>
</div></div>
</div>

<div class="card" id="formCard">
<div class="row"><h2 style="margin:0">Join a network</h2><button class="btn ghost" id="scanBtn" type="button">Rescan</button></div>
<div id="netList" class="list"><div class="empty">Scanning for nearby 2.4 GHz networks...</div></div>
<label for="ssid">Network name (SSID)</label>
<input id="ssid" name="ssid" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Pick a network or type it">
<label for="pass">Password</label>
<input id="pass" name="pass" type="password" maxlength="63" autocomplete="off" placeholder="Leave empty for an open network">
<div class="note">Passwords are stored on the device only. 2.4 GHz networks are supported; 5 GHz-only networks will not appear.</div>
<div id="formMsg" class="msg"></div>
<button class="btn" id="saveBtn" type="button">Save &amp; connect</button>
</div>

<div class="card">
<h2>Device hotspot</h2>
<dl class="hot">
<dt>Network</dt><dd>PulseGuard-Setup</dd>
<dt>Password</dt><dd>pulseguard123</dd>
<dt>Address</dt><dd>http://192.168.4.1/</dd>
</dl>
<div class="note">If your phone does not open this page automatically, stay connected to PulseGuard-Setup and open the address above in your browser.</div>
</div>
</div>

<script>
(function(){
  var $ = function(id){ return document.getElementById(id); };
  var state = { phase:"idle", timer:null, pollMs:2000 };
  var ssidInput = $("ssid"), passInput = $("pass"), saveBtn = $("saveBtn"), scanBtn = $("scanBtn");
  var formMsg = $("formMsg"), netList = $("netList");
  function setFormMsg(text, kind){
    if(!text){ formMsg.className="msg"; formMsg.textContent=""; return; }
    formMsg.className = "msg " + (kind || "err");
    formMsg.textContent = text;
  }
  function setFormEnabled(on){
    ssidInput.disabled = !on; passInput.disabled = !on; saveBtn.disabled = !on; scanBtn.disabled = !on;
  }
  function statusView(d){
    var dot = $("dot"), title = $("statusTitle"), msg = $("statusMsg"), pill = $("statusPill");
    dot.className = "dot"; pill.className = "pill";
    if(d.state === "connected"){
      dot.className = "dot ok"; title.textContent = "Connected";
      msg.textContent = d.message || "Wi-Fi connected. Closing the setup hotspot...";
    } else if(d.state === "joining"){
      dot.className = "dot busy"; title.textContent = "Connecting...";
      msg.textContent = d.message || "Trying to join the network. This can take up to 20 seconds.";
    } else if(d.message){
      dot.className = "dot err"; title.textContent = "Setup hotspot";
      msg.textContent = d.message;
    } else {
      title.textContent = "Setup hotspot active";
      msg.textContent = "Choose your home Wi-Fi network below to let PulseGuard go online.";
    }
    if(d.savedSsid){ pill.textContent = "Last saved: " + d.savedSsid; pill.className = "pill"; }
  }
  function renderNetworks(list){
    netList.textContent = "";
    if(!list || !list.length){
      var e = document.createElement("div"); e.className = "empty";
      e.textContent = "No networks found. You can still type the network name below.";
      netList.appendChild(e); return;
    }
    list.forEach(function(n){
      var b = document.createElement("button");
      b.type = "button"; b.className = "net";
      if(ssidInput.value === n.ssid) b.className = "net sel";
      var nm = document.createElement("span"); nm.className = "nm"; nm.textContent = n.ssid;
      var mt = document.createElement("span"); mt.className = "mt";
      var strength = n.rssi >= -60 ? "Strong" : (n.rssi >= -75 ? "Fair" : "Weak");
      mt.textContent = strength + " - " + (n.secure ? "Secured" : "Open");
      b.appendChild(nm); b.appendChild(mt);
      b.addEventListener("click", function(){
        ssidInput.value = n.ssid;
        Array.prototype.forEach.call(netList.children, function(c){ if(c.classList) c.classList.remove("sel"); });
        b.classList.add("sel");
        if(!n.secure){ passInput.value = ""; }
        passInput.focus();
        setFormMsg("");
      });
      netList.appendChild(b);
    });
  }
  function scanDone(){ if(state.phase === "idle") scanBtn.disabled = false; }
  function scan(){
    scanBtn.disabled = true;
    netList.textContent = "";
    var wait = document.createElement("div"); wait.className = "empty";
    wait.textContent = "Scanning for nearby 2.4 GHz networks...";
    netList.appendChild(wait);
    var ctrl = window.AbortController ? new AbortController() : null;
    var t = ctrl ? setTimeout(function(){ ctrl.abort(); }, 15000) : null;
    fetch("/scan", { cache:"no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(function(r){ return r.json(); })
      .then(function(d){
        if(t) clearTimeout(t);
        renderNetworks((d && d.networks) || []);
        scanDone();
      })
      .catch(function(){
        if(t) clearTimeout(t);
        netList.textContent = "";
        var e = document.createElement("div"); e.className = "empty";
        e.textContent = "Scan failed. Type the network name below and try again.";
        netList.appendChild(e);
        scanDone();
      });
  }
  function applyDeviceState(d){
    statusView(d);
    if(d.state === "connected"){
      state.phase = "connected";
      setFormEnabled(false);
      setFormMsg("Connected to " + (d.savedSsid || "Wi-Fi") + ". The setup hotspot will close now.", "ok");
      return;
    }
    if(d.state === "joining"){
      if(state.phase !== "joining"){
        state.phase = "joining";
        setFormEnabled(false);
      }
      return;
    }
    if(state.phase === "joining"){
      state.phase = "idle";
      setFormEnabled(true);
      setFormMsg(d.message || "", d.message ? "err" : "");
    } else if(state.phase === "connected"){
      state.phase = "idle";
      setFormEnabled(true);
    }
    if(state.phase === "idle" && d.message && !formMsg.textContent){
      setFormMsg(d.message, "err");
    }
  }
  function poll(){
    fetch("/status", { cache:"no-store" })
      .then(function(r){ return r.json(); })
      .then(function(d){
        applyDeviceState(d);
        state.pollMs = (state.phase === "joining") ? 650 : 2500;
      })
      .catch(function(){
        if(state.phase === "joining" || state.phase === "connected"){
          $("dot").className = "dot ok";
          $("statusTitle").textContent = "Setup finished";
          $("statusMsg").textContent = "The device switched to your Wi-Fi network. You can close this page.";
        }
        state.pollMs = 3000;
      })
      .then(function(){
        clearTimeout(state.timer);
        state.timer = setTimeout(poll, state.pollMs);
      });
  }
  saveBtn.addEventListener("click", function(){
    var ssid = ssidInput.value;
    var pass = passInput.value;
    if(!ssid || ssid.length > 32){ setFormMsg("Enter a network name (1-32 characters).", "err"); return; }
    if(pass.length !== 0 && (pass.length < 8 || pass.length > 63)){ setFormMsg("Password must be empty (open network) or 8-63 characters.", "err"); return; }
    setFormMsg("", "");
    setFormEnabled(false);
    var body = "ssid=" + encodeURIComponent(ssid) + "&pass=" + encodeURIComponent(pass);
    fetch("/save", { method:"POST", cache:"no-store", headers:{ "Content-Type":"application/x-www-form-urlencoded" }, body: body })
      .then(function(r){ return r.json().then(function(j){ return { ok: r.ok, data: j }; }); })
      .then(function(res){
        if(res.ok && res.data && res.data.ok){
          state.phase = "joining";
          clearTimeout(state.timer);
          state.timer = setTimeout(poll, 250);
          $("dot").className = "dot busy";
          $("statusTitle").textContent = "Connecting...";
          $("statusMsg").textContent = "Trying to join \"" + ssid + "\". Keep this page open.";
        } else {
          setFormMsg((res.data && res.data.error) || "Could not save the details. Please try again.", "err");
          state.phase = "idle";
          setFormEnabled(true);
        }
      })
      .catch(function(){
        setFormMsg("No response from PulseGuard. Make sure you are still connected to PulseGuard-Setup and try again.", "err");
        state.phase = "idle";
        setFormEnabled(true);
      });
  });
  scanBtn.addEventListener("click", scan);
  poll();
  scan();
})();
</script>
</body>
</html>
)PGHTML";

void handlePortalRoot() {
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "text/html", PORTAL_HTML);
}

struct ScanEntry {
  String ssid;
  int32_t rssi;
  bool secure;
};

void handlePortalScan() {
  if (netState != NET_PORTAL) {
    sendJson(409, "{\"ok\":false,\"error\":\"Portal is busy.\",\"networks\":[]}");
    return;
  }
  int n = WiFi.scanNetworks(false, false, false, 200);
  std::vector<ScanEntry> nets;
  if (n > 0) {
    nets.reserve(n < 30 ? (size_t)n : (size_t)30);
    for (int i = 0; i < n; ++i) {
      String ssid = WiFi.SSID(i);
      if (ssid.length() == 0 || ssid.length() > 32) continue;
      int32_t rssi = WiFi.RSSI(i);
      bool secure = (WiFi.encryptionType(i) != WIFI_AUTH_OPEN);
      bool merged = false;
      for (size_t j = 0; j < nets.size(); ++j) {
        if (nets[j].ssid == ssid) {
          merged = true;
          if (rssi > nets[j].rssi) {
            nets[j].rssi = rssi;
            nets[j].secure = secure;
          }
          break;
        }
      }
      if (!merged && nets.size() < 30) {
        ScanEntry entry;
        entry.ssid = ssid;
        entry.rssi = rssi;
        entry.secure = secure;
        nets.push_back(entry);
      }
    }
  }
  WiFi.scanDelete();
  std::sort(nets.begin(), nets.end(), [](const ScanEntry &a, const ScanEntry &b) {
    return a.rssi > b.rssi;
  });

  String json;
  json.reserve(64 + nets.size() * 72);
  json = "{\"ok\":true,\"networks\":[";
  for (size_t i = 0; i < nets.size(); ++i) {
    if (i > 0) json += ",";
    json += "{\"ssid\":\"";
    json += jsonEscape(nets[i].ssid);
    json += "\",\"rssi\":";
    json += String(nets[i].rssi);
    json += ",\"secure\":";
    json += nets[i].secure ? "true" : "false";
    json += "}";
  }
  json += "]}";
  sendJson(200, json);
}

void handlePortalStatus() {
  const char *stateStr = "portal";
  if (netState == NET_PORTAL_JOINING) {
    stateStr = "joining";
  } else if (netState == NET_PORTAL_CLOSING) {
    stateStr = "connected";
  }

  String message;
  if (netState == NET_PORTAL_JOINING) {
    message = String("Connecting to ") + cfgSsid + "...";
  } else {
    message = portalMessage;
  }

  String staSsid = "";
  if (WiFi.status() == WL_CONNECTED) {
    staSsid = WiFi.SSID();
  }

  String json;
  json.reserve(192);
  json = "{\"ok\":true,\"state\":\"";
  json += stateStr;
  json += "\",\"message\":\"";
  json += jsonEscape(message);
  json += "\",\"savedSsid\":\"";
  json += jsonEscape(haveSavedCreds ? cfgSsid : String(""));
  json += "\",\"ssid\":\"";
  json += jsonEscape(staSsid);
  json += "\",\"apSsid\":\"";
  json += AP_SSID;
  json += "\",\"ip\":\"192.168.4.1\",\"autoClose\":";
  json += portalAutoClose ? "true" : "false";
  json += "}";
  sendJson(200, json);
}

void handlePortalSave() {
  if (server.method() != HTTP_POST) {
    sendJson(405, "{\"ok\":false,\"error\":\"POST required.\"}");
    return;
  }
  if (netState != NET_PORTAL) {
    sendJson(409, "{\"ok\":false,\"error\":\"Setup is busy. Wait a moment and try again.\"}");
    return;
  }

  String ssid = server.arg("ssid");
  String pass = server.arg("pass");

  if (!validSsid(ssid)) {
    sendJson(400, "{\"ok\":false,\"error\":\"Enter a network name (1-32 characters).\"}");
    return;
  }
  if (!validPass(pass)) {
    sendJson(400, "{\"ok\":false,\"error\":\"Password must be empty (open network) or 8-63 characters.\"}");
    return;
  }
  if (!saveWifiCredentials(ssid, pass)) {
    sendJson(500, "{\"ok\":false,\"error\":\"Could not save to device storage. Please try again.\"}");
    return;
  }

  cfgSsid = ssid;
  cfgPass = pass;
  haveSavedCreds = true;
  portalAutoClose = false;
  bgAttemptActive = false;
  portalMessage = "";

  // Reply before starting the join so the page gets immediate feedback; the
  // portal stays up during joining and serves /status.
  sendJson(200, "{\"ok\":true,\"state\":\"joining\"}");

  uint32_t now = millis();
  setNetState(NET_PORTAL_JOINING, now);
  startWifiAttempt(cfgSsid, cfgPass, now);
  Serial.printf("[portal] saved credentials for SSID '%s', joining...\n", ssid.c_str());
}

void handlePortalNotFound() {
  if (server.method() == HTTP_GET || server.method() == HTTP_HEAD) {
    // Captive portal probes hit many different URLs; redirect everything to
    // the local setup page so phones/laptops open it automatically.
    server.sendHeader("Cache-Control", "no-store");
    server.sendHeader("Location", "http://192.168.4.1/", true);
    server.send(302, "text/plain", "");
  } else {
    server.send(405, "text/plain", "Method Not Allowed");
  }
}

void registerPortalRoutes() {
  server.on("/", HTTP_GET, handlePortalRoot);
  server.on("/scan", HTTP_GET, handlePortalScan);
  server.on("/status", HTTP_GET, handlePortalStatus);
  server.on("/save", HTTP_POST, handlePortalSave);
  server.onNotFound(handlePortalNotFound);
}

/* ==========================================================================
 * OLED display
 * ========================================================================== */

void showBootLine(const char *line1, const char *line2) {
  if (!oledReady) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextWrap(false);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println(line1);
  if (line2 != nullptr) display.println(line2);
  display.display();
}

bool i2cDevicePresent(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

bool readI2CRegister(uint8_t addr, uint8_t reg, uint8_t *value) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)addr, 1) != 1) return false;
  int v = Wire.read();
  if (v < 0) return false;
  *value = (uint8_t)v;
  return true;
}

bool writeI2CRegister(uint8_t addr, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

// MAX30100 FIFO recovery. The MAX30100_milan library computes the pending
// sample count as (writePtr - readPtr) & 15, which is 0 when the 16-deep FIFO
// is completely full (write pointer wrapped onto read pointer). If the loop
// blocks for >160 ms (boot delays, OLED refresh, HTTPS publish) the FIFO fills
// and overflows; the library then believes it is empty forever and never
// produces a raw sample/beat. Resetting both pointers to 0 lets new samples
// flow again.
void resetPoxFifo() {
  writeI2CRegister(0x57, 0x02, 0x00);  // FIFO_WRITE_POINTER
  writeI2CRegister(0x57, 0x04, 0x00);  // FIFO_READ_POINTER
  writeI2CRegister(0x57, 0x03, 0x00);  // FIFO_OVERFLOW_COUNTER
}

// Candidate I2C addresses on the shared bus: SSD1306 (0x3C or 0x3D),
// MAX30100 (0x57), MPU6050 (0x68, or 0x69 when AD0 is high).
static const uint8_t I2C_PROBE_ADDRS[] = {0x3C, 0x3D, 0x57, 0x68, 0x69};

void refreshI2CProbe() {
  i2cProbeCount = 0;
  for (size_t i = 0; i < sizeof(I2C_PROBE_ADDRS); ++i) {
    if (i2cDevicePresent(I2C_PROBE_ADDRS[i]) && i2cProbeCount < (uint8_t)sizeof(i2cProbeAddrs)) {
      i2cProbeAddrs[i2cProbeCount++] = I2C_PROBE_ADDRS[i];
    }
  }
}

bool i2cProbeHas(uint8_t addr) {
  for (uint8_t i = 0; i < i2cProbeCount; ++i) {
    if (i2cProbeAddrs[i] == addr) return true;
  }
  return false;
}

// Logs which expected I2C devices ACK on the shared bus and each sensor's
// state. Printed on the first call, whenever the state changes, and every
// ~12 s while something is still missing (so wiring can be fixed live).
void logSensorDiagnostics(uint32_t now, bool force) {
  refreshI2CProbe();
  mpuWhoAmIValid = false;
  if (i2cProbeHas(MPU_ADDR)) {
    mpuWhoAmIValid = readI2CRegister(MPU_ADDR, 0x75, &mpuWhoAmI);
  }
  uint32_t sig = 2166136261u;
  sig = (sig ^ (oledReady ? 1u : 0u)) * 16777619u;
  sig = (sig ^ (poxReady ? 2u : 0u)) * 16777619u;
  sig = (sig ^ (mpuReady ? 4u : 0u)) * 16777619u;
  sig = (sig ^ (uint32_t)(mpuWhoAmIValid ? (mpuWhoAmI + 1u) : 0u)) * 16777619u;
  sig = (sig ^ (uint32_t)i2cProbeCount) * 16777619u;
  for (uint8_t i = 0; i < i2cProbeCount; ++i) {
    sig = (sig ^ i2cProbeAddrs[i]) * 16777619u;
  }
  bool changed = !sensorDiagValid || sig != lastSensorDiagSig;
  if (!force && !changed && !elapsed(now, lastSensorDiagLogMs, 12000)) return;
  sensorDiagValid = true;
  lastSensorDiagSig = sig;
  lastSensorDiagLogMs = now;

  char line[96];
  int len = snprintf(line, sizeof(line), "[i2c] probe SDA=GPIO%d SCL=GPIO%d:", PIN_SDA, PIN_SCL);
  if (i2cProbeCount == 0) {
    snprintf(line + len, sizeof(line) - len, " no device ACKed (check 3V3, GND, wiring)");
  } else {
    len += snprintf(line + len, sizeof(line) - len, " ACK at");
    for (uint8_t i = 0; i < i2cProbeCount; ++i) {
      if (len >= (int)sizeof(line) - 6) break;
      int w = snprintf(line + len, sizeof(line) - len, " 0x%02X", i2cProbeAddrs[i]);
      if (w <= 0) break;
      len += w;
    }
  }
  Serial.println(line);

  const char *oledState = oledReady ? "ready"
                          : (i2cProbeHas(0x3D) ? "at-0x3D" : (i2cProbeHas(OLED_ADDR) ? "begin-failed" : "no-ack"));
  const char *poxState = poxReady ? "ready" : (i2cProbeHas(0x57) ? "begin-failed" : "no-ack");
  const char *mpuState = mpuReady ? "ready"
                          : (i2cProbeHas(0x69) ? "at-0x69" : (i2cProbeHas(MPU_ADDR) ? "init-failed" : "no-ack"));
  char mpuExtra[28] = "";
  if (!mpuReady && i2cProbeHas(MPU_ADDR)) {
    if (mpuWhoAmIValid) {
      snprintf(mpuExtra, sizeof(mpuExtra), " (WHO_AM_I=0x%02X)", mpuWhoAmI);
    } else {
      snprintf(mpuExtra, sizeof(mpuExtra), " (WHO_AM_I read failed)");
    }
  }
  Serial.printf("[sensor] SSD1306=%s MAX30100=%s MPU6050=%s%s\n", oledState, poxState, mpuState, mpuExtra);
}

void tryInitOled() {
  if (oledReady) return;
  if (!i2cDevicePresent(OLED_ADDR)) return;
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR, true, false)) {
    oledReady = true;
    display.setTextWrap(false);
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    // Adafruit_SSD1306's constructor sets a 400 kHz bus clock; keep the
    // shared bus at the tested 100 kHz for the MAX30100 and MPU6050.
    Wire.setClock(I2C_CLOCK_HZ);
    Wire.setTimeOut(I2C_TIMEOUT_MS);
    showBootLine("PulseGuard", "OLED ready");
    Serial.println("[sensor] SSD1306 ready");
    oledDirty = true;
  } else {
    Serial.println("[sensor] SSD1306 begin failed");
  }
}

// Each OLED row is 21 characters at text size 1 (6x8 font on 128x64).
void oledRow(uint8_t row, const char *fmt, ...) {
  char buf[22];
  va_list args;
  va_start(args, fmt);
  vsnprintf(buf, sizeof(buf), fmt, args);
  va_end(args);
  display.setCursor(0, row * 8);
  display.print(buf);
}

void oledTextRows(uint8_t startRow, const String &text, uint8_t maxRows) {
  uint8_t row = startRow;
  size_t pos = 0;
  while (pos < text.length() && row < startRow + maxRows && row < 8) {
    char buf[22];
    size_t n = text.length() - pos;
    if (n > 21) n = 21;
    memcpy(buf, text.c_str() + pos, n);
    buf[n] = '\0';
    display.setCursor(0, row * 8);
    display.print(buf);
    pos += n;
    row++;
  }
}

void renderOled() {
  if (!oledReady) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setTextWrap(false);

  int hr = 0, spo2 = 0;
  bool hrValid = false, spo2Valid = false;
  computeVitals(hr, hrValid, spo2, spo2Valid);
  char hrBuf[8];
  char spBuf[8];
  if (hrValid) snprintf(hrBuf, sizeof(hrBuf), "%d", hr); else snprintf(hrBuf, sizeof(hrBuf), "--");
  if (spo2Valid) snprintf(spBuf, sizeof(spBuf), "%d%%", spo2); else snprintf(spBuf, sizeof(spBuf), "--");

  if (netState == NET_PORTAL || netState == NET_PORTAL_JOINING || netState == NET_PORTAL_CLOSING) {
    oledRow(0, "PulseGuard SETUP");
    oledRow(1, "AP: %s", AP_SSID);
    oledRow(2, "Pass: %s", AP_PASS);
    oledRow(3, "Open: 192.168.4.1");
    if (netState == NET_PORTAL_JOINING) {
      oledRow(5, "Joining Wi-Fi...");
      oledRow(6, "%.21s", cfgSsid.c_str());
      oledRow(7, "Please wait");
    } else if (netState == NET_PORTAL_CLOSING) {
      oledRow(5, "Connected!");
      oledRow(6, "Closing hotspot");
    } else if (portalAutoClose) {
      oledRow(5, "Wi-Fi lost");
      oledRow(6, "Retrying saved");
      oledRow(7, "portal stays open");
    } else if (portalMessage.length() > 0) {
      oledRow(5, "Setup message:");
      oledTextRows(6, portalMessage, 2);
    } else {
      oledRow(5, "Connect to hotspot");
      oledRow(6, "and open the address");
      oledRow(7, "above in a browser");
    }
  } else if (netState == NET_CONNECTING_SAVED || netState == NET_RECONNECTING) {
    oledRow(0, "PulseGuard");
    if (netState == NET_CONNECTING_SAVED) {
      oledRow(1, "WiFi connecting");
      oledRow(2, "%.21s", cfgSsid.c_str());
      uint32_t secs = (millis() - wifiAttemptStartedAt) / 1000;
      oledRow(3, "Wait %lus (max %lus)", (unsigned long)secs, (unsigned long)(BOOT_WIFI_TIMEOUT_MS / 1000));
    } else {
      oledRow(1, "WiFi lost - retry");
      uint32_t secs = (millis() - offlineSince) / 1000;
      oledRow(2, "Offline %lus / %lus", (unsigned long)secs, (unsigned long)(RUNTIME_PORTAL_AFTER_MS / 1000));
      oledRow(3, "%.21s", cfgSsid.c_str());
    }
    oledRow(4, "HR %sbpm SpO2 %s", hrBuf, spBuf);
    const char *mv = impactLatched ? "impact" : liveMovement;
    oledRow(5, "Mv:%s SOS:%s", mv, sosLabel());
    oledRow(6, "POX:%s MPU:%s", poxReady ? "OK" : "--", mpuReady ? "OK" : "--");
    oledRow(7, "F:%lu NTP:%s", (unsigned long)publishFailTotal, ntpSynced ? "OK" : "--");
  } else {
    // Online (or boot if called before the first state change).
    oledRow(0, "PulseGuard #%lu", (unsigned long)txSeq);
    oledRow(1, "HR %sbpm SpO2 %s", hrBuf, spBuf);
    long aCenti = scaleAccelCenti(liveAccelDyn);
    long gDeci = scaleGyroDeci(liveGyroDps);
    oledRow(2, "A %ld.%02ldg G %ld.%ldd/s", aCenti / 100, aCenti % 100, gDeci / 10, gDeci % 10);
    const char *mv = impactLatched ? "impact" : liveMovement;
    oledRow(3, "Mv:%s SOS:%s", mv, sosLabel());
    oledRow(4, "POX:%s MPU:%s", poxReady ? "OK" : "--", mpuReady ? "OK" : "--");
    if (netState == NET_ONLINE) {
      oledRow(5, "WiFi: ONLINE");
      String ip = WiFi.localIP().toString();
      oledRow(6, "IP: %s", ip.c_str());
    } else {
      oledRow(5, "WiFi: starting");
      oledRow(6, "IP: 0.0.0.0");
    }
    oledRow(7, "F:%lu NTP:%s", (unsigned long)publishFailTotal, ntpSynced ? "OK" : "--");
  }

  display.display();
  lastOledRefreshMs = millis();
  oledDirty = false;
}

void serviceOled(uint32_t now) {
  if (!oledReady) return;
  if (!oledDirty && !elapsed(now, lastOledRefreshMs, OLED_REFRESH_MS)) return;
  renderOled();
}

/* ==========================================================================
 * Sensors (independent, non-blocking init/retry; never while(1))
 * ========================================================================== */

void tryInitPox() {
  if (poxReady) return;
  if (pox.begin(PULSEOXIMETER_DEBUGGINGMODE_RAW_VALUES)) {
    pox.setIRLedCurrent(POX_IR_LED_CURRENT);
    // MAX30100::begin() calls Wire.begin() and Wire.setClock(400000).
    Wire.setClock(I2C_CLOCK_HZ);
    Wire.setTimeOut(I2C_TIMEOUT_MS);
    I2Cdev::readTimeout = I2C_TIMEOUT_MS;
    resetPoxFifo();
    avgHr = 0;
    avgSp = 0;
    restartMeasureWindow(millis());
    lastPoxDiagMs = millis();
    poxReady = true;
    const char *ledMa = POX_IR_LED_CURRENT == MAX30100_LED_CURR_50MA ? "50"
                       : (POX_IR_LED_CURRENT == MAX30100_LED_CURR_24MA ? "24" : "11");
    Serial.printf("[sensor] MAX30100 ready (IR %s mA, measuring %us window)\n",
                  ledMa, (unsigned)MEASURE_WINDOW_SEC);
    oledDirty = true;
  }
}

// Clones sold as "MPU6050" often contain an MPU6500 / MPU9250 family part.
// Those report a different WHO_AM_I (0x70-0x74) but share the basic register
// map used here (WHO_AM_I, PWR_MGMT_1, CONFIG, accel/gyro data registers).
bool mpuIdCompatible(uint8_t rawId) {
  return rawId == 0x68 || (rawId >= 0x70 && rawId <= 0x74);
}

void tryInitMpu() {
  if (mpuReady) return;
  bool ok = mpu.testConnection();
  uint8_t rawId = 0;
  bool haveId = readI2CRegister(MPU_ADDR, 0x75, &rawId);
  if (haveId) {
    mpuWhoAmI = rawId;
    mpuWhoAmIValid = true;
  }
  if (!ok && haveId && mpuIdCompatible(rawId)) {
    ok = true;
    Serial.printf("[sensor] MPU6050-compatible WHO_AM_I=0x%02X accepted\n", rawId);
  }
  if (!ok) return;
  mpu.initialize();  // +/-2 g, +/-250 deg/s, sleep off (MPU6050 1.4.5)
  mpu.setDLPFMode(MPU6050_DLPF_BW_42);
  mpu.setRate(4);  // 1 kHz / (1 + 4) = 200 Hz internal sample rate
  Wire.setClock(I2C_CLOCK_HZ);
  Wire.setTimeOut(I2C_TIMEOUT_MS);
  mpuReady = true;
  mpuZeroStreak = 0;
  Serial.println("[sensor] MPU6050 ready");
  oledDirty = true;
}

void sampleMpu(uint32_t now) {
  // Burst-read accel + temp + gyro in one I2C transaction and validate the
  // result. The shared bus occasionally returns short/corrupt reads; the old
  // separate getAcceleration()/getRotation() calls ignored the read status and
  // could keep stale bytes in the shared buffer (e.g. a tiny "accel" magnitude
  // reading as ~0.96 g dynamic and firing false impacts that restart the
  // MAX30100 measurement window every few seconds).
  int16_t ax = 0, ay = 0, az = 0, gx = 0, gy = 0, gz = 0;
  bool readOk = false;
  float af = 0.0f;
  for (uint8_t attempt = 0; attempt < 3 && !readOk; attempt++) {
    uint8_t raw[14];
    int8_t got = I2Cdev::readBytes(MPU_ADDR, 0x3B, 14, raw, I2Cdev::readTimeout, &Wire);
    if (got != 14) continue;
    ax = (int16_t)(((uint16_t)raw[0] << 8) | raw[1]);
    ay = (int16_t)(((uint16_t)raw[2] << 8) | raw[3]);
    az = (int16_t)(((uint16_t)raw[4] << 8) | raw[5]);
    gx = (int16_t)(((uint16_t)raw[8] << 8) | raw[9]);
    gy = (int16_t)(((uint16_t)raw[10] << 8) | raw[11]);
    gz = (int16_t)(((uint16_t)raw[12] << 8) | raw[13]);
    af = sqrtf((float)ax * (float)ax + (float)ay * (float)ay + (float)az * (float)az);
    // At rest |a| is ~1 g (16384 raw); real impacts boost it, while free-fall
    // approaches 0. Anything below 0.5 g or above the +/-2 g vector maximum
    // (~3.46 g) is a corrupt read, not a physical sample.
    if (af >= 8192.0f && af <= 57000.0f) readOk = true;
  }

  if (!readOk) {
    // Keep the previous live values and retry init after ~1 s of failures.
    mpuZeroStreak++;
    if (mpuZeroStreak >= MPU_ZERO_FAIL_SAMPLES) {
      mpuReady = false;
      liveAccelDyn = 0.0f;
      liveGyroDps = 0.0f;
      liveMovement = "steady";
      Serial.println("[sensor] MPU6050 stopped responding, will retry init");
      oledDirty = true;
    }
    return;
  }
  mpuZeroStreak = 0;

  float accel = fabsf(af / ACCEL_FS_2G_LSB - 1.0f);
  if (!isfinite(accel) || accel < 0.0f) accel = 0.0f;
  if (accel > ACCEL_MAX_G) accel = ACCEL_MAX_G;

  float gf = sqrtf((float)gx * (float)gx + (float)gy * (float)gy + (float)gz * (float)gz);
  float gyro = gf / GYRO_FS_250_LSB;
  if (!isfinite(gyro) || gyro < 0.0f) gyro = 0.0f;
  if (gyro > GYRO_MAX_DPS) gyro = GYRO_MAX_DPS;

  liveAccelDyn = accel;
  liveGyroDps = gyro;
  liveMovement = classifyMovement(accel, gyro);

  if (elapsed(now, lastMpuLogMs, 2000)) {
    lastMpuLogMs = now;
    Serial.printf("[mpu] raw ax=%d ay=%d az=%d gx=%d gy=%d gz=%d dyn=%.2f gyro=%.1f mv=%s\n",
                  (int)ax, (int)ay, (int)az, (int)gx, (int)gy, (int)gz,
                  accel, gyro, liveMovement);
  }

  bool isImpact = (accel >= ACCEL_IMPACT_ONLY_G) ||
                  (accel >= ACCEL_IMPACT_WITH_GYRO_G && gyro >= GYRO_IMPACT_DPS);
  if (isImpact) {
    if (!impactLatched) {
      impactLatched = true;
      impactPeakAccel = accel;
      impactPeakGyro = gyro;
      if (elapsed(now, lastImpactTriggerMs, IMPACT_RETRIGGER_MS)) {
        lastImpactTriggerMs = now;
        immediatePublish = true;
        Serial.printf("[impact] %.2f g, %.0f deg/s -> immediate publish\n", accel, gyro);
      }
      oledDirty = true;
    } else {
      if (accel > impactPeakAccel) impactPeakAccel = accel;
      if (gyro > impactPeakGyro) impactPeakGyro = gyro;
    }
  }
}

void serviceSensors(uint32_t now) {
  // Retry missing sensors independently every 3 s; never block the main loop.
  if (!oledReady || !poxReady || !mpuReady) {
    if (elapsed(now, lastSensorInitAttemptMs, SENSOR_RETRY_MS)) {
      lastSensorInitAttemptMs = now;
      if (!oledReady) tryInitOled();
      if (!poxReady) tryInitPox();
      if (!mpuReady) tryInitMpu();
      logSensorDiagnostics(now, false);
    }
  }

  if (poxReady) {
    pox.update();
    if (elapsed(now, lastPoxFifoCheckMs, 50)) {
      lastPoxFifoCheckMs = now;
      uint8_t ovf = 0;
      if (readI2CRegister(0x57, 0x03, &ovf) && ovf != 0) {
        // Overflow implies the FIFO is full (pointers equal) and the library
        // is wedged. Reset pointers; new samples resume immediately.
        resetPoxFifo();
        Serial.printf("[pox] fifo overflow (%u) -> reset\n", (unsigned)ovf);
      }
    }
    if (elapsed(now, lastPoxDiagMs, POX_DIAG_INTERVAL_MS)) {
      lastPoxDiagMs = now;
      Serial.printf("[pox] hr=%.1f spo2=%u redBias=%u sec=%u samples=%u/%u avg=%d/%d\n",
                    pox.getHeartRate(), (unsigned)pox.getSpO2(),
                    (unsigned)pox.getRedLedCurrentBias(), (unsigned)measureSec,
                    (unsigned)hrWindow.size(), (unsigned)spWindow.size(), avgHr, avgSp);
    }
  }

  // Button debounce: stable level for 45 ms produces a press edge only.
  bool raw = (digitalRead(PIN_BUTTON) == LOW);
  if (raw != buttonRaw) {
    buttonRaw = raw;
    buttonRawChangedAt = now;
  }
  if (buttonRaw != buttonStable && elapsed(now, buttonRawChangedAt, BUTTON_DEBOUNCE_MS)) {
    buttonStable = buttonRaw;
    if (buttonStable) {
      buttonPressPending = true;
      immediatePublish = true;
      Serial.println("[button] SOS press edge queued");
      oledDirty = true;
    }
  }

  if (mpuReady) {
    if (elapsed(now, lastMpuSampleMs, MPU_SAMPLE_MS)) {
      lastMpuSampleMs = now;
      sampleMpu(now);
    }
  } else {
    liveAccelDyn = 0.0f;
    liveGyroDps = 0.0f;
    liveMovement = "steady";
  }
}

/* ==========================================================================
 * Telemetry publishing (HTTPS PUT to Firebase RTDB)
 * ========================================================================== */

bool publishOnce() {
  txSeq++;

  int hr = 0, spo2 = 0;
  bool hrValid = false, spo2Valid = false;
  computeVitals(hr, hrValid, spo2, spo2Valid);

  bool useImpact = impactLatched;
  float aOut = useImpact ? impactPeakAccel : liveAccelDyn;
  float gOut = useImpact ? impactPeakGyro : liveGyroDps;
  const char *mOut = useImpact ? "impact" : liveMovement;
  long aMilli = scaleAccelMilli(aOut);
  long gCenti = scaleGyroCenti(gOut);

  // Strict button alternation: lastSentButton true -> send release (false)
  // before another press (true) can be published.
  bool sendTrue = (!lastSentButton && buttonPressPending);
  bool sendImpact = impactLatched;

  // Firebase RTDB server-value placeholder {".sv":"timestamp"} resolves to
  // epoch milliseconds without relying on NTP.
  char payload[512];
  int len = snprintf(payload, sizeof(payload),
                     "{\"heartRate\":%d,\"heartRateValid\":%s,\"spo2\":%d,\"spo2Valid\":%s,"
                     "\"accelMagnitude\":%ld.%03ld,\"gyroMagnitude\":%ld.%02ld,"
                     "\"movementState\":\"%s\",\"impactDetected\":false,"
                     "\"buttonPressed\":%s,\"seq\":%lu,\"online\":true,"
                     "\"updatedAt\":{\".sv\":\"timestamp\"}}",
                     hr, hrValid ? "true" : "false", spo2, spo2Valid ? "true" : "false",
                     aMilli / 1000, aMilli % 1000, gCenti / 100, gCenti % 100,
                     mOut, sendTrue ? "true" : "false", (unsigned long)txSeq);
  if (len <= 0 || len >= (int)sizeof(payload)) {
    Serial.printf("[http] payload formatting failed (%d)\n", len);
    return false;
  }

  if (!httpClientStarted) {
    tlsClient.setInsecure();  // prototype: Firebase RTDB public write path, no secret stored
    tlsClient.setHandshakeTimeout(TLS_HANDSHAKE_TIMEOUT_S);
    http.setReuse(true);
    http.setConnectTimeout(HTTP_CONNECT_TIMEOUT_MS);
    http.setTimeout(HTTP_READ_TIMEOUT_MS);
    if (!http.begin(tlsClient, RTDB_URL)) {
      Serial.println("[http] begin failed");
      lastHttpCode = 0;
      http.end();
      tlsClient.stop();
      return false;
    }
    http.addHeader("Content-Type", "application/json");
    httpClientStarted = true;
  }

  int code = http.PUT((uint8_t *)payload, (size_t)len);
  lastHttpCode = code;

  if (code >= 200 && code < 300) {
    // Drain the echoed response body so the keep-alive connection can be reused.
    http.getString();
    lastPublishOk = true;
    if (sendTrue) {
      buttonPressPending = false;
      lastSentButton = true;
      immediatePublish = true;  // push the strict-alternation release snapshot next
    } else {
      lastSentButton = false;
      if (buttonPressPending) immediatePublish = true;
    }
    if (sendImpact) {
      impactLatched = false;
      impactPeakAccel = 0.0f;
      impactPeakGyro = 0.0f;
    }
    return true;
  }

  String detail;
  if (code > 0) {
    detail = http.getString();
    if (detail.length() > 120) detail = detail.substring(0, 120);
  }
  if (code < 0) {
    Serial.printf("[http] publish #%lu failed: %d (%s)\n",
                  (unsigned long)txSeq, code, HTTPClient::errorToString(code).c_str());
  } else {
    Serial.printf("[http] publish #%lu failed: HTTP %d %s\n",
                  (unsigned long)txSeq, code, detail.c_str());
  }
  lastPublishOk = false;
  // Reset the TLS/HTTP client completely on any failure; next attempt re-begins.
  http.end();
  tlsClient.stop();
  httpClientStarted = false;
  return false;
}

void servicePublish(uint32_t now) {
  if (netState != NET_ONLINE) return;
  if (WiFi.status() != WL_CONNECTED) return;
  if (!uploadDue && !immediatePublish) return;
  if (!reached(now, nextAttemptAt)) return;  // backoff after a failed attempt

  // Clear before the attempt; publishOnce() sets it again on success when a
  // release snapshot or a queued press needs an immediate follow-up.
  immediatePublish = false;
  bool ok = publishOnce();
  uint32_t done = millis();
  lastPublishDoneMs = done;

  if (ok) {
    publishOkTotal++;
    nextAttemptAt = done;
    uploadDue = false;
    // Any HTTP/TLS publish blocks the main loop and can overflow the 160 ms
    // MAX30100 FIFO, so clear the FIFO and restart the quiet measurement window
    // after upload.
    resetPoxFifo();
    restartMeasureWindow(done);
    Serial.printf("[http] published #%lu ok (total=%lu, code=%d)\n",
                  (unsigned long)txSeq, (unsigned long)publishOkTotal, lastHttpCode);
  } else {
    publishFailTotal++;
    immediatePublish = true;  // retry pending snapshot after backoff
    nextAttemptAt = done + PUBLISH_RETRY_MS;
    oledDirty = true;
  }
}

/* ==========================================================================
 * Setup / loop
 * ========================================================================== */

void setup() {
  Serial.begin(115200);
  delay(150);
  Serial.println();
  Serial.println("[boot] PulseGuard ESP32-C3 firmware");
  esp_reset_reason_t resetReason = esp_reset_reason();
  Serial.printf("[boot] reset reason: %s (%d)\n", resetReasonName(resetReason), (int)resetReason);

  // Button first so a hold at power-on is measured from the earliest moment.
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  bool bootButtonLow = (digitalRead(PIN_BUTTON) == LOW);
  uint32_t bootButtonLowAt = bootButtonLow ? millis() : 0;

  // Shared I2C bus at 100 kHz with short transaction timeouts.
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(I2C_CLOCK_HZ);
  Wire.setTimeOut(I2C_TIMEOUT_MS);
  I2Cdev::readTimeout = I2C_TIMEOUT_MS;

  registerPortalRoutes();
  tryInitOled();
  if (oledReady) showBootLine("PulseGuard", "Starting...");

  // Hold GPIO10 to GND for ~1.5 s at boot to force the setup portal.
  bool forcePortal = false;
  if (bootButtonLow || digitalRead(PIN_BUTTON) == LOW) {
    if (!bootButtonLow) {
      bootButtonLow = true;
      bootButtonLowAt = millis();
    }
    if (oledReady) showBootLine("Hold for setup", "Keep button held...");
    while (digitalRead(PIN_BUTTON) == LOW) {
      if (elapsed(millis(), bootButtonLowAt, FORCE_PORTAL_HOLD_MS)) {
        forcePortal = true;
        break;
      }
      delay(5);
    }
  }
  Serial.printf("[boot] force setup portal: %s\n", forcePortal ? "yes" : "no");

  loadWifiCredentials();
  Serial.printf("[boot] saved Wi-Fi: %s\n", haveSavedCreds ? cfgSsid.c_str() : "(none)");

  // Initialize publish timers.
  lastImpactTriggerMs = millis() - IMPACT_RETRIGGER_MS;
  restartMeasureWindow(millis());
  lastPoxDiagMs = millis();
  nextAttemptAt = millis();
  lastOledRefreshMs = 0;
  oledDirty = true;

  // First sensor init attempts now; missing sensors are retried from loop().
  uint32_t now = millis();
  lastSensorInitAttemptMs = now;
  tryInitPox();
  tryInitMpu();
  logSensorDiagnostics(millis(), true);
  lastMpuSampleMs = millis() - MPU_SAMPLE_MS;

  // Initialize debouncer to the current physical level: a button held through
  // boot (for the portal) must not generate a phantom SOS edge once released.
  buttonRaw = (digitalRead(PIN_BUTTON) == LOW);
  buttonStable = buttonRaw;
  buttonRawChangedAt = millis();

  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  applyWifiTxPower();

  now = millis();
  if (forcePortal) {
    openPortal(false, "", now);
  } else if (haveSavedCreds) {
    setNetState(NET_CONNECTING_SAVED, now);
    startWifiAttempt(cfgSsid, cfgPass, now);
  } else {
    openPortal(false, "", now);
  }

  // Setup work (OLED, sensor init, Wi-Fi start) blocks long enough for the
  // MAX30100 FIFO to fill and overflow before the first loop() call. Clear it
  // and start the measurement window from a clean state right before loop().
  resetPoxFifo();
  restartMeasureWindow(millis());
  lastPoxFifoCheckMs = millis();
  lastMpuLogMs = millis();

  Serial.printf("[boot] setup complete in %lu ms (state=%s)\n",
                (unsigned long)millis(), netStateName(netState));
}

void loop() {
  uint32_t now = millis();

  serviceNetworking(now);

  // Captive DNS + setup HTTP server stay responsive while the portal is open
  // (including during a join attempt and the short closing delay).
  if (portalOpen) {
    dnsServer.processNextRequest();
    server.handleClient();
    uint32_t hb = millis();
    if (elapsed(hb, lastPortalHeartbeatMs, 10000)) {
      lastPortalHeartbeatMs = hb;
      Serial.printf("[portal] alive: mode=%s ap='%s' ip=%s stations=%u tx=%d heap=%lu\n",
                    wifiModeName(), AP_SSID, WiFi.softAPIP().toString().c_str(),
                    (unsigned)WiFi.softAPgetStationNum(), (int)WiFi.getTxPower(),
                    (unsigned long)ESP.getFreeHeap());
    }
  }

  now = millis();
  serviceSensors(now);
  serviceMeasure(now);
  serviceTime(now);
  servicePublish(now);
  serviceOled(millis());
}
