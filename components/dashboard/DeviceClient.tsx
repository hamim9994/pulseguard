"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  BellRing,
  Check,
  Copy,
  Cpu,
  Database,
  Droplet,
  ExternalLink,
  Globe,
  HeartPulse,
  Link as LinkIcon,
  RotateCcw,
  ShieldAlert,
  Siren,
  Volume2,
  Wifi,
} from "lucide-react";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import { cx, formatUpdatedLabel } from "@/lib/format";
import type { DeviceThresholds } from "@/lib/types";

interface ThresholdField {
  key: keyof DeviceThresholds;
  label: string;
  helper: string;
  unit: string;
  min: number;
  max: number;
  step?: number;
}

const THRESHOLD_FIELDS: ThresholdField[] = [
  { key: "hrLow", label: "Heart rate low", helper: "Sustained bradycardia limit.", unit: "bpm", min: 30, max: 100 },
  { key: "hrHigh", label: "Heart rate high", helper: "Sustained tachycardia limit.", unit: "bpm", min: 80, max: 220 },
  { key: "spo2Low", label: "Oxygen saturation low", helper: "Valid SpO₂ readings only.", unit: "%", min: 70, max: 100 },
  {
    key: "fallImpactG",
    label: "Fall impact threshold",
    helper: "Combined with stillness and HR context.",
    unit: "g",
    min: 0.8,
    max: 8,
    step: 0.1,
  },
  { key: "sustainedSeconds", label: "Sustain duration", helper: "How long a vital must stay out of range.", unit: "sec", min: 1, max: 60 },
  { key: "cooldownSeconds", label: "Alert cooldown", helper: "Minimum gap between repeated triggers.", unit: "sec", min: 0, max: 300 },
];

export function DeviceClient() {
  const {
    live,
    nowMs,
    device,
    dataMode,
    pushToast,
    simulateAlert,
    testSiren,
    testNotification,
    soundEnabled,
    soundReady,
    notificationsEnabled,
  } = useAlertCenter();

  const [savedThresholds, setSavedThresholds] = useState<DeviceThresholds>(device.thresholds);
  const [savedPublicEnabled, setSavedPublicEnabled] = useState(device.publicEnabled);
  const [draft, setDraft] = useState<DeviceThresholds>(device.thresholds);
  const [publicEnabled, setPublicEnabled] = useState(device.publicEnabled);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedThresholds) || publicEnabled !== savedPublicEnabled,
    [draft, publicEnabled, savedPublicEnabled, savedThresholds],
  );

  const publicPath = `/live/${device.publicId}`;
  const publicUrl = typeof window !== "undefined" ? `${window.location.origin}${publicPath}` : publicPath;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
    } catch {
      // Clipboard API can be blocked on insecure origins; fall back to a prompt-less toast.
    }
    setCopied(true);
    pushToast({ tone: "success", title: "Live link copied", detail: "Anyone with this link can view live vitals." });
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = async () => {
    if (!dirty) return;
    setSaving(true);
    try {
      if (dataMode === "live") {
        const response = await fetch("/api/device", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ publicEnabled, thresholds: draft }),
        });
        if (!response.ok) throw new Error(`Request failed (${response.status})`);
      }
      setSavedThresholds(draft);
      setSavedPublicEnabled(publicEnabled);
      pushToast({
        tone: "success",
        title: "Device settings saved",
        detail: "New alert thresholds apply to the next telemetry evaluation.",
      });
    } catch (error) {
      pushToast({
        tone: "error",
        title: "Could not save device settings",
        detail: error instanceof Error ? error.message : "Check the database connection and try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const updateField = (key: keyof DeviceThresholds, raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const resetDraft = () => {
    setDraft(savedThresholds);
    setPublicEnabled(savedPublicEnabled);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-head__copy">
          <h2 className="page-title">Device &amp; sensors</h2>
          <p className="page-subtitle">
            Connection health, sensing hardware and alert rules for {device.name}.
          </p>
        </div>
        <div className="page-actions">
          {dirty ? (
            <button type="button" className="btn btn--ghost btn--md" onClick={resetDraft} disabled={saving}>
              <RotateCcw size={15} aria-hidden="true" />
              Discard
            </button>
          ) : null}
          <button type="button" className="btn btn--primary btn--md" onClick={() => void handleSave()} disabled={!dirty || saving}>
            <Check size={16} aria-hidden="true" />
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>

      <section className="device-top-grid">
        <article className="card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Connection</h2>
              <p className="card__subtitle">ESP32 telemetry path and worker status</p>
            </div>
            <span className={cx("pill", live.online ? "pill--success" : "pill--error")}>
              <span className="pill__dot" aria-hidden="true" />
              {live.online ? "Online" : "Offline"}
            </span>
          </header>
          <div className="card__body">
            <dl className="info-list">
              <div className="info-row">
                <dt>
                  <span className="info-row__icon" aria-hidden="true">
                    <Cpu size={16} />
                  </span>
                  Hardware
                </dt>
                <dd>
                  ESP32 · MAX30100 · MPU6050
                  <span>Firmware pushes a 1 Hz snapshot with event counters</span>
                </dd>
              </div>
              <div className="info-row">
                <dt>
                  <span className="info-row__icon" aria-hidden="true">
                    <Database size={16} />
                  </span>
                  Transport
                </dt>
                <dd>
                  Firebase Realtime Database
                  <span>heartrealtime-default-rtdb.firebaseio.com</span>
                </dd>
              </div>
              <div className="info-row">
                <dt>
                  <span className="info-row__icon" aria-hidden="true">
                    <Wifi size={16} />
                  </span>
                  Last telemetry
                </dt>
                <dd>
                  {formatUpdatedLabel(live.updatedAt, nowMs)}
                  <span>
                    {live.heartRate} bpm · {live.spo2}% SpO₂ · {live.accelMagnitude.toFixed(2)} g
                  </span>
                </dd>
              </div>
              <div className="info-row">
                <dt>
                  <span className="info-row__icon" aria-hidden="true">
                    <Activity size={16} />
                  </span>
                  Worker
                </dt>
                <dd>
                  Listening for events
                  <span>Alert rules, PostgreSQL writes and Web Push enabled</span>
                </dd>
              </div>
            </dl>
          </div>
        </article>

        <article className="card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Public live page</h2>
              <p className="card__subtitle">A read-only view anyone can open with the link</p>
            </div>
            <span className="kpi__icon-tile" aria-hidden="true">
              <Globe size={18} strokeWidth={1.8} />
            </span>
          </header>
          <div className="card__body">
            <div className="public-link-box">
              <span className="public-link-box__icon" aria-hidden="true">
                <LinkIcon size={15} />
              </span>
              <code className="public-link-box__url">{publicPath}</code>
              <button type="button" className="btn btn--secondary btn--xs" onClick={() => void handleCopy()}>
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            <div className="switch-row">
              <div>
                <p className="switch-row__title">Public sharing</p>
                <p className="switch-row__detail">
                  Show live heart rate, SpO₂, online status and active alerts.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={publicEnabled}
                aria-label="Toggle public live page"
                className={cx("switch", publicEnabled && "is-on")}
                onClick={() => setPublicEnabled((value) => !value)}
              >
                <span className="switch__thumb" />
              </button>
            </div>

            <div className="privacy-note">
              <ShieldAlert size={15} aria-hidden="true" />
              <p>
                Raw gyro and accelerometer samples, alert history and threshold settings never appear on the public
                page.
              </p>
            </div>

            <div className="card__actions">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => void handleCopy()}>
                <Copy size={14} aria-hidden="true" />
                Copy live link
              </button>
              <Link href={publicPath} target="_blank" rel="noreferrer" className="btn btn--primary btn--sm">
                <ExternalLink size={14} aria-hidden="true" />
                Open live page
              </Link>
            </div>
          </div>
        </article>
      </section>

      <article className="card">
        <header className="card__header">
          <div>
            <h2 className="card__title">Sensors</h2>
            <p className="card__subtitle">Three inputs feed the alert engine</p>
          </div>
          <span className="pill pill--success">
            <span className="pill__dot" aria-hidden="true" />
            All sensors reporting
          </span>
        </header>
        <div className="card__body">
          <div className="sensor-grid">
            <div className="sensor-tile">
              <span className="sensor-tile__icon" aria-hidden="true">
                <HeartPulse size={19} strokeWidth={1.8} />
              </span>
              <div className="sensor-tile__copy">
                <p className="sensor-tile__name">MAX30100</p>
                <p className="sensor-tile__role">Pulse oximetry</p>
              </div>
              <div className="sensor-tile__reading">
                <strong>{live.heartRate} bpm</strong>
                <span>{live.spo2}% SpO₂</span>
              </div>
              <span className="sensor-tile__state">
                <span className="status-dot status-dot--success" aria-hidden="true" />
                Valid readings
              </span>
            </div>

            <div className="sensor-tile">
              <span className="sensor-tile__icon" aria-hidden="true">
                <Activity size={19} strokeWidth={1.8} />
              </span>
              <div className="sensor-tile__copy">
                <p className="sensor-tile__name">MPU6050</p>
                <p className="sensor-tile__role">Accelerometer + gyro</p>
              </div>
              <div className="sensor-tile__reading">
                <strong>{live.accelMagnitude.toFixed(2)} g</strong>
                <span className="sensor-tile__capitalize">{live.movementState}</span>
              </div>
              <span className="sensor-tile__state">
                <span className="status-dot status-dot--success" aria-hidden="true" />
                Fall detection armed
              </span>
            </div>

            <div className="sensor-tile">
              <span className="sensor-tile__icon" aria-hidden="true">
                <Siren size={19} strokeWidth={1.8} />
              </span>
              <div className="sensor-tile__copy">
                <p className="sensor-tile__name">Pushbutton</p>
                <p className="sensor-tile__role">Manual SOS trigger</p>
              </div>
              <div className="sensor-tile__reading">
                <strong>Ready</strong>
                <span>Edge counted</span>
              </div>
              <span className="sensor-tile__state">
                <span className="status-dot status-dot--success" aria-hidden="true" />
                No press detected
              </span>
            </div>
          </div>
        </div>
      </article>

      <section className="device-bottom-grid">
        <article className="card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Alert thresholds</h2>
              <p className="card__subtitle">Prototype limits evaluated before an alert is raised — not a medical diagnosis.</p>
            </div>
            {dirty ? <span className="pill pill--warning">Unsaved changes</span> : null}
          </header>
          <div className="card__body">
            <div className="form-grid">
              {THRESHOLD_FIELDS.map((field) => (
                <label className="threshold-field" key={field.key}>
                  <span className="threshold-field__label">{field.label}</span>
                  <span className="threshold-field__control">
                    <input
                      type="number"
                      inputMode="decimal"
                      value={draft[field.key]}
                      min={field.min}
                      max={field.max}
                      step={field.step ?? 1}
                      onChange={(event) => updateField(field.key, event.target.value)}
                    />
                    <span className="threshold-field__unit">{field.unit}</span>
                  </span>
                  <span className="threshold-field__helper">{field.helper}</span>
                </label>
              ))}
            </div>
          </div>
        </article>

        <article className="card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Test tools</h2>
              <p className="card__subtitle">Run a safe drill to check sound, notifications and the alert dialog.</p>
            </div>
          </header>
          <div className="card__body">
            <div className="test-grid">
              <button type="button" className="test-tile" onClick={() => void testSiren()}>
                <span className="test-tile__icon" aria-hidden="true">
                  <Volume2 size={17} />
                </span>
                <span className="test-tile__copy">
                  <span className="test-tile__title">Test siren</span>
                  <span className="test-tile__detail">{soundEnabled && soundReady ? "Sound is ready" : "Plays for 2.5 seconds"}</span>
                </span>
              </button>
              <button type="button" className="test-tile" onClick={() => void testNotification()}>
                <span className="test-tile__icon" aria-hidden="true">
                  <BellRing size={17} />
                </span>
                <span className="test-tile__copy">
                  <span className="test-tile__title">Test notification</span>
                  <span className="test-tile__detail">{notificationsEnabled ? "Permission granted" : "Asks for permission"}</span>
                </span>
              </button>
              <button
                type="button"
                className="test-tile test-tile--danger"
                onClick={() => simulateAlert("fall")}
              >
                <span className="test-tile__icon" aria-hidden="true">
                  <ShieldAlert size={17} />
                </span>
                <span className="test-tile__copy">
                  <span className="test-tile__title">Simulate a fall</span>
                  <span className="test-tile__detail">Opens the emergency dialog</span>
                </span>
              </button>
              <button
                type="button"
                className="test-tile test-tile--danger"
                onClick={() => simulateAlert("button")}
              >
                <span className="test-tile__icon" aria-hidden="true">
                  <Siren size={17} />
                </span>
                <span className="test-tile__copy">
                  <span className="test-tile__title">Simulate SOS button</span>
                  <span className="test-tile__detail">Same flow as the physical button</span>
                </span>
              </button>
              <button
                type="button"
                className="test-tile test-tile--danger"
                onClick={() => simulateAlert("abnormal_hr")}
              >
                <span className="test-tile__icon" aria-hidden="true">
                  <HeartPulse size={17} />
                </span>
                <span className="test-tile__copy">
                  <span className="test-tile__title">Simulate abnormal HR</span>
                  <span className="test-tile__detail">Sustained high heart rate alert</span>
                </span>
              </button>
              <button
                type="button"
                className="test-tile test-tile--danger"
                onClick={() => simulateAlert("low_spo2")}
              >
                <span className="test-tile__icon" aria-hidden="true">
                  <Droplet size={17} />
                </span>
                <span className="test-tile__copy">
                  <span className="test-tile__title">Simulate low SpO₂</span>
                  <span className="test-tile__detail">Low oxygen saturation alert</span>
                </span>
              </button>
            </div>
            <p className="test-note">
              {dataMode === "demo"
                ? "Demo drills show the live alert flow in this browser. Connect Firebase and PostgreSQL to store them."
                : "Drills open locally in this browser. Use the worker test route to send a real Web Push."}
            </p>
          </div>
        </article>
      </section>
    </div>
  );
}
