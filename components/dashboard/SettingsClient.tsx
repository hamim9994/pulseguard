"use client";

import Link from "next/link";
import { BellRing, Database, ExternalLink, ShieldCheck, Volume2 } from "lucide-react";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import { Avatar } from "@/components/ui/Avatar";
import { cx } from "@/lib/format";

export function SettingsClient() {
  const {
    device,
    dataMode,
    soundEnabled,
    soundReady,
    notificationsEnabled,
    notificationsMuted,
    enableSound,
    disableSound,
    enableNotifications,
    disableNotifications,
    testSiren,
    testNotification,
  } = useAlertCenter();

  const browserNotificationsOn = notificationsEnabled && !notificationsMuted;

  const handleNotificationToggle = async () => {
    if (browserNotificationsOn) {
      await disableNotifications();
      return;
    }
    await enableNotifications();
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-head__copy">
          <h2 className="page-title">Settings</h2>
          <p className="page-subtitle">Choose how PulseGuard gets your attention and how long monitoring data is kept.</p>
        </div>
      </div>

      <div className="settings-grid">
        <article className="card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Emergency delivery</h2>
              <p className="card__subtitle">Applies to this browser and device</p>
            </div>
            <span className={cx("pill", soundEnabled ? "pill--success" : "pill--neutral")}>
              <span className="pill__dot" aria-hidden="true" />
              {soundEnabled ? "Sound on" : "Sound off"}
            </span>
          </header>
          <div className="card__body">
            <div className="setting-row">
              <span className="setting-row__icon" aria-hidden="true">
                <Volume2 size={18} strokeWidth={1.8} />
              </span>
              <div className="setting-row__copy">
                <p className="setting-row__title">Emergency siren</p>
                <p className="setting-row__detail">
                  Loops a two-tone siren in this tab when an emergency alert arrives. Browsers require one tap to unlock
                  audio.
                </p>
                {soundEnabled && !soundReady ? (
                  <p className="setting-row__hint">Tap the switch off and on again if the browser locked audio.</p>
                ) : null}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={soundEnabled}
                aria-label="Emergency siren"
                className={cx("switch", soundEnabled && "is-on")}
                onClick={() => {
                  if (soundEnabled) disableSound();
                  else void enableSound();
                }}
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
                  Shows a system notification when an alert arrives. Web Push can reach signed-in caregivers even when
                  this tab is closed.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={browserNotificationsOn}
                aria-label="Browser notifications"
                className={cx("switch", browserNotificationsOn && "is-on")}
                onClick={() => void handleNotificationToggle()}
              >
                <span className="switch__thumb" />
              </button>
            </div>

            <div className="settings-test-row">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => void testSiren()}>
                <Volume2 size={14} aria-hidden="true" />
                Play test siren
              </button>
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => void testNotification()}>
                <BellRing size={14} aria-hidden="true" />
                Send test notification
              </button>
            </div>
          </div>
        </article>

        <article className="card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Caregiver profile</h2>
              <p className="card__subtitle">The account that acknowledges alerts</p>
            </div>
          </header>
          <div className="card__body">
            <div className="profile-summary">
              <Avatar initials="HM" size="lg" />
              <div>
                <p className="profile-summary__name">Hamim</p>
                <p className="profile-summary__role">Primary caregiver · Admin</p>
              </div>
            </div>
            <dl className="info-list info-list--compact">
              <div className="info-row">
                <dt>Monitored person</dt>
                <dd>{device.patientName}</dd>
              </div>
              <div className="info-row">
                <dt>Primary device</dt>
                <dd>
                  {device.name}
                  <span>{device.deviceId}</span>
                </dd>
              </div>
              <div className="info-row">
                <dt>Session mode</dt>
                <dd>
                  {dataMode === "live" ? "Live workspace" : "Demo workspace"}
                  <span>
                    {dataMode === "live"
                      ? "Connected to PostgreSQL and Firebase"
                      : "Fixtures and simulated telemetry — no hardware needed"}
                  </span>
                </dd>
              </div>
            </dl>
          </div>
        </article>

        <article className="card settings-card--wide">
          <header className="card__header">
            <div>
              <h2 className="card__title">Data &amp; privacy</h2>
              <p className="card__subtitle">What is stored, what is shared, and for how long</p>
            </div>
            <span className="kpi__icon-tile" aria-hidden="true">
              <ShieldCheck size={18} strokeWidth={1.8} />
            </span>
          </header>
          <div className="card__body">
            <div className="data-grid">
              <div className="data-tile">
                <span className="data-tile__icon" aria-hidden="true">
                  <Database size={17} />
                </span>
                <p className="data-tile__title">PostgreSQL history</p>
                <p className="data-tile__detail">
                  1 Hz vitals and alert events are batched by the worker. Raw samples are kept for 90 days, then hourly
                  rollups for 12 months.
                </p>
              </div>
              <div className="data-tile">
                <span className="data-tile__icon" aria-hidden="true">
                  <ShieldCheck size={17} />
                </span>
                <p className="data-tile__title">Private by default</p>
                <p className="data-tile__detail">
                  Raw accelerometer and gyro samples never leave the private device node. The public page receives only
                  a sanitized live projection.
                </p>
              </div>
              <div className="data-tile">
                <span className="data-tile__icon" aria-hidden="true">
                  <ExternalLink size={17} />
                </span>
                <p className="data-tile__title">Public live link</p>
                <p className="data-tile__detail">
                  Your public link is <code>/live/{device.publicId}</code>. Rotate it from the device page if it is
                  shared too widely.
                </p>
                <Link href="/dashboard/device" className="text-link data-tile__link">
                  Manage public sharing
                </Link>
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
