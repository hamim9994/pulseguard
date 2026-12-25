"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BellRing,
  Droplet,
  HeartPulse,
  LayoutDashboard,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { AlertOverlay } from "@/components/alerts/AlertOverlay";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import { BrandMark } from "@/components/ui/BrandMark";
import { ToastRegion } from "@/components/ui/ToastRegion";
import { clamp, cx, formatTime, formatUpdatedLabel } from "@/lib/format";

export function PublicLiveClient() {
  const {
    live,
    nowMs,
    device,
    soundEnabled,
    soundReady,
    notificationsEnabled,
    enableSound,
    disableSound,
    enableNotifications,
    testSiren,
    pushToast,
    dataMode,
  } = useAlertCenter();
  const [soundBusy, setSoundBusy] = useState(false);

  const sirenArmed = soundEnabled && soundReady;
  const hrMarker = `${clamp(((live.heartRate - 40) / 100) * 100, 0, 100)}%`;
  const spo2Fill = `${clamp(live.spo2, 0, 100)}%`;

  const handleSirenToggle = async () => {
    if (soundBusy) return;
    if (sirenArmed) {
      disableSound();
      return;
    }
    setSoundBusy(true);
    await enableSound();
    setSoundBusy(false);
  };

  const handleNotificationToggle = async () => {
    if (notificationsEnabled) {
      pushToast({
        tone: "neutral",
        title: "Notifications are already on",
        detail: "Manage or block them from your browser's site settings.",
      });
      return;
    }
    await enableNotifications();
  };

  return (
    <div className="public-shell">
      <header className="public-topbar">
        <Link href="/" className="brand" aria-label="PulseGuard live monitor">
          <BrandMark size={34} />
          <span className="brand-word">PulseGuard</span>
        </Link>
        <div className="public-topbar__right">
          <span className="public-topbar__status">
            <span className={cx("status-dot", live.online ? "status-dot--success" : "status-dot--error")} aria-hidden="true" />
            {live.online ? "Live" : "Offline"}
          </span>
          <Link href="/dashboard" className="btn btn--secondary btn--sm public-topbar__dashboard">
            <LayoutDashboard size={15} aria-hidden="true" />
            <span>Caregiver dashboard</span>
            <span className="public-topbar__dashboard-short">Dashboard</span>
          </Link>
        </div>
      </header>

      <main className="public-main">
        <div className="public-head">
          <div>
            <p className="eyebrow">Live health monitor</p>
            <h1 className="public-title">Your live vitals</h1>
            <p className="public-subtitle">
              Streaming from {device.name} · {formatUpdatedLabel(live.updatedAt, nowMs)}
            </p>
          </div>
          <span className={cx("pill", live.online ? "pill--success" : "pill--error")}>
            <span className="pill__dot" aria-hidden="true" />
            {live.online ? "Device online" : "Device offline"}
          </span>
        </div>

        {!live.online ? (
          <div className="offline-banner" role="status">
            <span className="offline-banner__icon" aria-hidden="true">
              <WifiOff size={18} />
            </span>
            <div>
              <p className="offline-banner__title">Waiting for the device to reconnect</p>
              <p className="offline-banner__detail">
                Showing the last received vitals from {formatTime(live.updatedAt)}. Check the ESP32 power and Wi-Fi
                connection if this continues.
              </p>
            </div>
          </div>
        ) : null}

        <section className="live-grid" aria-label="Live vitals">
          <article className="live-card live-card--ink">
            <div className="live-card__top">
              <div className="live-card__label-row">
                <span className="live-card__label live-card__label--on-ink">Heart rate</span>
                <span className="kpi__live-chip">
                  <span className="status-dot status-dot--mint" aria-hidden="true" />
                  {live.online ? "Live" : "Last known"}
                </span>
              </div>
              <span className="live-card__icon live-card__icon--on-ink" aria-hidden="true">
                <HeartPulse size={19} strokeWidth={1.8} />
              </span>
            </div>
            <div className="live-card__value-row">
              <span className="live-card__value live-card__value--lead">{live.heartRateValid ? live.heartRate : "—"}</span>
              <span className="live-card__unit live-card__unit--on-ink">bpm</span>
            </div>
            <p className="live-card__status live-card__status--on-ink">
              {live.heartRateValid ? "Within resting range" : "No valid pulse reading — check finger contact"}
            </p>

            <div className="hr-scale" aria-hidden="true">
              <div className="hr-scale__track">
                <span className="hr-scale__zone" />
                <span className="hr-scale__marker" style={{ left: hrMarker }} />
              </div>
              <div className="hr-scale__labels">
                <span>40</span>
                <span className="hr-scale__safe">Resting range 60–100</span>
                <span>140</span>
              </div>
            </div>

            <svg className="live-wave" viewBox="0 0 520 70" fill="none" preserveAspectRatio="none" aria-hidden="true">
              <path
                d="M0 38h92l9-18 12 36 10-27 8 9h54l11-25 11 44 10-30 7 11h62l9-14 12 25 10-20 8 9h57l10-19 12 36 10-25 8 8h100"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="520"
                className="pulse-trace__line"
              />
            </svg>
          </article>

          <article className="live-card">
            <div className="live-card__top">
              <div className="live-card__label-row">
                <span className="live-card__label">Oxygen saturation</span>
              </div>
              <span className="live-card__icon" aria-hidden="true">
                <Droplet size={19} strokeWidth={1.8} />
              </span>
            </div>
            <div className="live-card__value-row">
              <span className="live-card__value">{live.spo2Valid ? live.spo2 : "—"}</span>
              <span className="live-card__unit">%</span>
            </div>
            <p className="live-card__status">
              {live.spo2Valid ? "Normal range · 95–100%" : "Invalid reading — check sensor contact"}
            </p>

            <div className="spo2-gauge">
              <div className="spo2-gauge__track">
                <span className="spo2-gauge__fill" style={{ width: live.spo2Valid ? spo2Fill : "0%" }} />
                <span className="spo2-gauge__threshold" style={{ left: "92%" }} />
              </div>
              <div className="spo2-gauge__labels">
                <span>0%</span>
                <span>Alert below 92%</span>
                <span>100%</span>
              </div>
            </div>

            <div className="live-card__foot">
              <span className="kpi__icon-tile kpi__icon-tile--sm" aria-hidden="true">
                <Activity size={16} strokeWidth={1.8} />
              </span>
              <div>
                <p className="live-card__foot-title">Movement is {live.movementState}</p>
                <p className="live-card__foot-detail">MPU6050 · {live.accelMagnitude.toFixed(2)} g</p>
              </div>
            </div>
          </article>
        </section>

        <section className="public-lower-grid" aria-label="Emergency readiness and alert triggers">
          <article className="live-card">
            <div className="live-card__top">
              <div>
                <h2 className="card__title">Emergency alerts on this device</h2>
                <p className="card__subtitle">Arm sound and notifications before you need them</p>
              </div>
              <span className={cx("pill", sirenArmed ? "pill--success" : "pill--neutral")}>
                <span className="pill__dot" aria-hidden="true" />
                {sirenArmed ? "Siren ready" : "Not armed"}
              </span>
            </div>

            <div className="readiness-list">
              <div className="setting-row">
                <span className="setting-row__icon" aria-hidden="true">
                  {sirenArmed ? <Volume2 size={18} strokeWidth={1.8} /> : <VolumeX size={18} strokeWidth={1.8} />}
                </span>
                <div className="setting-row__copy">
                  <p className="setting-row__title">Emergency siren</p>
                  <p className="setting-row__detail">
                    Loops an audible siren in this tab if a fall, unusual heart rate or button press is detected.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sirenArmed}
                  aria-label="Enable emergency siren"
                  className={cx("switch", sirenArmed && "is-on")}
                  onClick={() => void handleSirenToggle()}
                  disabled={soundBusy}
                >
                  <span className="switch__thumb" />
                </button>
              </div>

              <div className="setting-row">
                <span className="setting-row__icon" aria-hidden="true">
                  <BellRing size={18} strokeWidth={1.8} />
                </span>
                <div className="setting-row__copy">
                  <p className="setting-row__title">Browser notifications</p>
                  <p className="setting-row__detail">
                    Shows an alert as a system notification while this page is open.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={notificationsEnabled}
                  aria-label="Enable browser notifications"
                  className={cx("switch", notificationsEnabled && "is-on")}
                  onClick={() => void handleNotificationToggle()}
                >
                  <span className="switch__thumb" />
                </button>
              </div>
            </div>

            <div className="readiness-foot">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => void testSiren()}>
                <Volume2 size={14} aria-hidden="true" />
                Play short test
              </button>
              <p className="readiness-foot__note">
                Browsers need one tap before sound can play. {dataMode === "demo" ? "This page is running in demo mode." : ""}
              </p>
            </div>
          </article>

          <article className="live-card">
            <div className="live-card__top">
              <div>
                <h2 className="card__title">What triggers an alert</h2>
                <p className="card__subtitle">Signals checked continuously by the monitor</p>
              </div>
            </div>
            <ul className="trigger-list">
              <li className="trigger-row">
                <span className="trigger-row__icon" aria-hidden="true">
                  <ShieldAlert size={17} strokeWidth={1.8} />
                </span>
                <div>
                  <p className="trigger-row__title">Fall or strong impact</p>
                  <p className="trigger-row__detail">MPU6050 gyro and accelerometer readings, confirmed with heart-rate context.</p>
                </div>
              </li>
              <li className="trigger-row">
                <span className="trigger-row__icon" aria-hidden="true">
                  <HeartPulse size={17} strokeWidth={1.8} />
                </span>
                <div>
                  <p className="trigger-row__title">Unusual heart rate or oxygen</p>
                  <p className="trigger-row__detail">Sustained readings outside the configured range raise an emergency alert.</p>
                </div>
              </li>
              <li className="trigger-row">
                <span className="trigger-row__icon" aria-hidden="true">
                  <Siren size={17} strokeWidth={1.8} />
                </span>
                <div>
                  <p className="trigger-row__title">SOS pushbutton</p>
                  <p className="trigger-row__detail">Pressing the physical button on the device alerts caregivers instantly.</p>
                </div>
              </li>
            </ul>
          </article>
        </section>

        <footer className="public-foot">
          <div className="public-foot__note">
            <ShieldCheck size={15} aria-hidden="true" />
            <p>
              PulseGuard is a prototype monitor, not a medical device. In an emergency, contact local emergency services.
            </p>
          </div>
          <Link href="/dashboard" className="text-link">
            Open caregiver dashboard
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </footer>
      </main>

      <AlertOverlay viewer="public" />
      <ToastRegion />
    </div>
  );
}
