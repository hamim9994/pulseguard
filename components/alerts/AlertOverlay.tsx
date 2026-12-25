"use client";

import { useEffect, useRef } from "react";
import { Check, HeartPulse, ShieldAlert, Siren, Volume2, VolumeX, X } from "lucide-react";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import { ALERT_TYPE_META } from "@/lib/fixtures";
import { formatRelative } from "@/lib/format";

interface AlertOverlayProps {
  viewer?: "admin" | "public";
}

export function AlertOverlay({ viewer = "admin" }: AlertOverlayProps) {
  const {
    overlayAlert: alert,
    nowMs,
    sirenActive,
    localSilenced,
    resumeSiren,
    acknowledgeAlert,
    silenceLocal,
    dismissOverlay,
  } = useAlertCenter();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!alert) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => primaryRef.current?.focus(), 40);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        silenceLocal();
        dismissOverlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus.current?.focus?.();
    };
  }, [alert, dismissOverlay, silenceLocal]);

  if (!alert) return null;

  const meta = ALERT_TYPE_META[alert.type];
  const isAdmin = viewer === "admin";
  const showPlayButton = !sirenActive && !localSilenced;

  const handlePrimary = () => {
    if (isAdmin) {
      void acknowledgeAlert(alert.id);
    } else {
      silenceLocal();
      dismissOverlay();
    }
  };

  const handleClose = () => {
    silenceLocal();
    dismissOverlay();
  };

  return (
    <div className="alert-backdrop" role="presentation">
      <div
        className="alert-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="alert-dialog-title"
        aria-describedby="alert-dialog-description"
      >
        <div className="alert-dialog__top">
          <span className={`alert-dialog__icon${sirenActive ? " is-ringing" : ""}`} aria-hidden="true">
            {alert.type === "button" ? <Siren size={24} /> : <ShieldAlert size={24} />}
            {sirenActive ? <span className="alert-dialog__ping" /> : null}
          </span>
          <button type="button" className="icon-btn icon-btn--quiet" onClick={handleClose} aria-label="Silence and close alert dialog">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="eyebrow eyebrow--error">Emergency alert</p>
        <h2 id="alert-dialog-title" className="alert-dialog__title">
          {meta.label}
        </h2>
        <p id="alert-dialog-description" className="alert-dialog__meta">
          {alert.patientName} · {alert.deviceName} · {formatRelative(alert.triggeredAt, nowMs)}
        </p>

        <div className="alert-dialog__vitals">
          <div className="alert-vital">
            <span className="alert-vital__label">
              <HeartPulse size={14} aria-hidden="true" /> Heart rate
            </span>
            <span className="alert-vital__value">
              {alert.heartRate}
              <small>bpm</small>
            </span>
          </div>
          <div className="alert-vital">
            <span className="alert-vital__label">SpO₂</span>
            <span className="alert-vital__value">
              {alert.spo2}
              <small>%</small>
            </span>
          </div>
          <div className="alert-vital">
            <span className="alert-vital__label">{alert.impactG ? "Impact" : "Trigger"}</span>
            <span className="alert-vital__value">
              {alert.impactG ? alert.impactG.toFixed(1) : "SOS"}
              {alert.impactG ? <small>g</small> : null}
            </span>
          </div>
        </div>

        <p className="alert-dialog__note">{alert.note}</p>

        <div className={`siren-state${sirenActive ? " is-live" : ""}`}>
          <span className="siren-state__icon" aria-hidden="true">
            {sirenActive ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </span>
          <div className="siren-state__copy">
            <p className="siren-state__title">
              {sirenActive
                ? "Emergency siren playing"
                : localSilenced
                  ? "Siren silenced on this device"
                  : "Siren is waiting for sound permission"}
            </p>
            <p className="siren-state__detail">
              {sirenActive
                ? "Acknowledge or silence the siren to stop the sound."
                : localSilenced
                  ? "The alert remains active until a caregiver acknowledges it."
                  : "Browsers need a tap before they can play audio."}
            </p>
          </div>
          {showPlayButton ? (
            <button type="button" className="btn btn--secondary btn--xs" onClick={() => void resumeSiren()}>
              Play siren
            </button>
          ) : null}
          {sirenActive ? (
            <div className="siren-bars" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </div>
          ) : null}
        </div>

        <div className="alert-dialog__actions">
          {isAdmin ? (
            <>
              {localSilenced ? (
                <button type="button" className="btn btn--secondary btn--md" onClick={dismissOverlay}>
                  Close
                </button>
              ) : (
                <button type="button" className="btn btn--secondary btn--md" onClick={silenceLocal}>
                  Silence on this device
                </button>
              )}
              <button ref={primaryRef} type="button" className="btn btn--primary btn--md" onClick={handlePrimary}>
                <Check size={16} aria-hidden="true" />
                Acknowledge alert
              </button>
            </>
          ) : (
            <>
              {localSilenced ? (
                <button type="button" className="btn btn--secondary btn--md" onClick={dismissOverlay}>
                  Close
                </button>
              ) : null}
              <button ref={primaryRef} type="button" className="btn btn--primary btn--md" onClick={handlePrimary}>
                <VolumeX size={16} aria-hidden="true" />
                {sirenActive ? "Silence siren" : "Close alert"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
