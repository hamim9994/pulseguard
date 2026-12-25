"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Download,
  Droplet,
  ExternalLink,
  Minus,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { ActivityList } from "@/components/dashboard/ActivityList";
import { AlertsTable } from "@/components/dashboard/AlertsTable";
import { AlertDonut } from "@/components/charts/AlertDonut";
import { GroupedBarChart } from "@/components/charts/GroupedBarChart";
import { Sparkline } from "@/components/charts/Sparkline";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import {
  ALERT_TYPE_META,
  buildActivity,
  buildAlertMix,
  buildDemoAlerts,
  buildOverviewData,
} from "@/lib/fixtures";
import { cx, formatUpdatedLabel, toCsv } from "@/lib/format";
import type { AlertRecord, AlertType, OverviewData, RangeKey } from "@/lib/types";

type TypeFilter = "all" | AlertType;
const DAY = 24 * 60 * 60 * 1000;

const TYPE_OPTIONS: Array<{ value: TypeFilter; label: string }> = [
  { value: "all", label: "All types" },
  { value: "fall", label: "Falls" },
  { value: "low_spo2", label: "Low SpO₂" },
  { value: "abnormal_hr", label: "Abnormal HR" },
  { value: "button", label: "SOS button" },
];

function HeartRateDialog({ onClose }: { onClose: () => void }) {
  const { live, nowMs, device } = useAlertCenter();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rows = [
    { label: "Sensor", value: "MAX30100 · pulse oximetry" },
    { label: "Current reading", value: live.heartRateValid ? `${live.heartRate} bpm` : "No valid reading" },
    { label: "Signal status", value: live.heartRateValid ? "Valid · good perfusion" : "Check finger contact" },
    { label: "Last update", value: formatUpdatedLabel(live.updatedAt, nowMs) },
    { label: "Expected resting range", value: "60–100 bpm" },
    { label: "Device", value: device.name },
  ];

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="detail-dialog detail-dialog--compact" role="dialog" aria-modal="true" aria-labelledby="hr-detail-title">
        <div className="detail-dialog__head">
          <div>
            <p className="eyebrow">Sensor detail</p>
            <h2 id="hr-detail-title" className="detail-dialog__title">
              Heart rate reading
            </h2>
          </div>
          <button type="button" className="icon-btn icon-btn--quiet" onClick={onClose} aria-label="Close heart rate details">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="hr-detail__value">
          <span className="hr-detail__number">{live.heartRateValid ? live.heartRate : "—"}</span>
          <span className="hr-detail__unit">bpm</span>
          <span className="pill pill--success hr-detail__pill">
            <span className="pill__dot" aria-hidden="true" />
            {live.heartRateValid ? "Live" : "No signal"}
          </span>
        </div>
        <dl className="hr-detail__list">
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="detail-dialog__actions">
          <button type="button" className="btn btn--primary btn--md" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function OverviewClient({ initialNowMs }: { initialNowMs: number }) {
  const { live, nowMs, device, dataMode, pushToast } = useAlertCenter();
  const [range, setRange] = useState<RangeKey>("7d");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [hrDetailsOpen, setHrDetailsOpen] = useState(false);
  const [alerts, setAlerts] = useState<AlertRecord[]>(() => buildDemoAlerts(initialNowMs, device));
  const [liveOverview, setLiveOverview] = useState<OverviewData | null>(null);

  useEffect(() => {
    if (dataMode !== "live") return;
    let cancelled = false;
    fetch(`/api/overview?range=${range}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Overview request failed (${response.status})`);
        return (await response.json()) as OverviewData;
      })
      .then((data) => {
        if (cancelled) return;
        setLiveOverview(data);
        setAlerts(Array.isArray(data.allAlerts) ? data.allAlerts : data.recentAlerts ?? []);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          pushToast({
            tone: "error",
            title: "Could not refresh overview",
            detail: error instanceof Error ? error.message : "Check the database connection.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dataMode, pushToast, range]);

  useEffect(() => {
    if (dataMode !== "demo") return;
    const onUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; status: AlertRecord["status"]; at: number }>).detail;
      setAlerts((current) =>
        current.map((alert) =>
          alert.id === detail.id
            ? {
                ...alert,
                status: detail.status,
                acknowledgedAt: detail.status === "acknowledged" ? detail.at : alert.acknowledgedAt,
                resolvedAt: detail.status === "resolved" ? detail.at : alert.resolvedAt,
              }
            : alert,
        ),
      );
    };
    const onRaised = (event: Event) => {
      const detail = (event as CustomEvent<{ alert: AlertRecord }>).detail;
      if (!detail?.alert) return;
      setAlerts((current) =>
        current.some((alert) => alert.id === detail.alert.id) ? current : [detail.alert, ...current],
      );
    };
    window.addEventListener("pulseguard:alert-updated", onUpdate);
    window.addEventListener("pulseguard:alert-raised", onRaised);
    return () => {
      window.removeEventListener("pulseguard:alert-updated", onUpdate);
      window.removeEventListener("pulseguard:alert-raised", onRaised);
    };
  }, [dataMode]);

  const base = useMemo<OverviewData>(
    () => (liveOverview && liveOverview.range === range ? liveOverview : buildOverviewData(initialNowMs, range, device)),
    [device, initialNowMs, liveOverview, range],
  );

  const windowMs = range === "24h" ? DAY : 7 * DAY;
  const scopedAlerts = useMemo(
    () => alerts.filter((alert) => alert.triggeredAt >= initialNowMs - windowMs),
    [alerts, initialNowMs, windowMs],
  );
  const alertMix = useMemo(() => buildAlertMix(scopedAlerts), [scopedAlerts]);
  const alertsToday = alerts.filter((alert) => alert.triggeredAt >= initialNowMs - DAY).length;
  const yesterdayCount = alerts.filter(
    (alert) => alert.triggeredAt < initialNowMs - DAY && alert.triggeredAt >= initialNowMs - 2 * DAY,
  ).length;
  const alertsDelta = alertsToday - yesterdayCount;
  const activeNow = alerts.filter((alert) => alert.status === "active").length;
  const acknowledgedNow = alerts.filter((alert) => alert.status === "acknowledged").length;
  const activity = useMemo(() => buildActivity(initialNowMs, alerts), [alerts, initialNowMs]);
  const filteredAlerts = useMemo(
    () => (typeFilter === "all" ? scopedAlerts : scopedAlerts.filter((alert) => alert.type === typeFilter)),
    [scopedAlerts, typeFilter],
  );

  const updateAlertStatus = useCallback(
    async (alert: AlertRecord, status: "acknowledged" | "resolved") => {
      if (dataMode === "live") {
        try {
          const response = await fetch(`/api/alerts/${encodeURIComponent(alert.id)}/${status === "acknowledged" ? "acknowledge" : "resolve"}`, {
            method: "POST",
          });
          if (!response.ok) throw new Error(`Request failed (${response.status})`);
        } catch (error) {
          pushToast({
            tone: "error",
            title: status === "acknowledged" ? "Could not acknowledge alert" : "Could not resolve alert",
            detail: error instanceof Error ? error.message : "Please try again.",
          });
          return;
        }
      }
      const at = Date.now();
      setAlerts((current) =>
        current.map((item) =>
          item.id === alert.id
            ? {
                ...item,
                status,
                acknowledgedAt: status === "acknowledged" ? at : item.acknowledgedAt ?? at,
                resolvedAt: status === "resolved" ? at : item.resolvedAt,
              }
            : item,
        ),
      );
      pushToast({
        tone: "success",
        title: status === "acknowledged" ? "Alert acknowledged" : "Alert resolved",
        detail:
          status === "acknowledged"
            ? `${ALERT_TYPE_META[alert.type].label} is acknowledged and remains open until resolved.`
            : `${ALERT_TYPE_META[alert.type].label} has been closed.`,
      });
    },
    [dataMode, pushToast],
  );

  const handleExport = () => {
    const rows = scopedAlerts.map((alert) => ({
      id: alert.id,
      type: alert.type,
      status: alert.status,
      triggered_at: new Date(alert.triggeredAt).toISOString(),
      heart_rate_bpm: alert.heartRate,
      spo2_pct: alert.spo2,
      impact_g: alert.impactG ?? "",
      summary: alert.summary,
      note: alert.note,
    }));
    const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `pulseguard-alerts-${range}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    pushToast({ tone: "success", title: "Report exported", detail: `${rows.length} alerts saved as CSV.` });
  };

  const alertsDeltaBadge =
    alertsDelta > 0
      ? { className: "trend-badge--negative", icon: ArrowUpRight, text: `+${alertsDelta} vs yesterday` }
      : alertsDelta < 0
        ? { className: "trend-badge--positive", icon: ArrowDownRight, text: `${alertsDelta} vs yesterday` }
        : { className: "trend-badge--neutral", icon: Minus, text: "Same as yesterday" };
  const AlertsDeltaIcon = alertsDeltaBadge.icon;

  const movementCopy =
    live.movementState === "impact"
      ? { value: "Impact", badge: "Impact detected", tone: "trend-badge--negative", meta: `MPU6050 · ${live.accelMagnitude.toFixed(2)} g peak` }
      : live.movementState === "motion"
        ? { value: "Moving", badge: "Motion noted", tone: "trend-badge--neutral", meta: `MPU6050 · ${live.accelMagnitude.toFixed(2)} g force` }
        : { value: "Steady", badge: "No impact", tone: "trend-badge--positive", meta: `MPU6050 · ${live.accelMagnitude.toFixed(2)} g · gyro calm` };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-head__copy">
          <h2 className="page-title">Health overview</h2>
          <p className="page-subtitle">
            Live heart, oxygen and movement readings from {device.patientName}&apos;s {device.name}.
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented" role="group" aria-label="Time range">
            <button
              type="button"
              className={cx("segmented__btn", range === "24h" && "is-active")}
              onClick={() => setRange("24h")}
              aria-pressed={range === "24h"}
            >
              24 hours
            </button>
            <button
              type="button"
              className={cx("segmented__btn", range === "7d" && "is-active")}
              onClick={() => setRange("7d")}
              aria-pressed={range === "7d"}
            >
              7 days
            </button>
          </div>
          <button type="button" className="btn btn--secondary btn--md" onClick={handleExport}>
            <Download size={15} aria-hidden="true" />
            Export
          </button>
          <Link href={`/live/${device.publicId}`} target="_blank" rel="noreferrer" className="btn btn--primary btn--md">
            <ExternalLink size={15} aria-hidden="true" />
            Live page
          </Link>
        </div>
      </div>

      <section className="kpi-grid" aria-label="Key health metrics">
        <article className="kpi kpi--ink">
          <div className="kpi__head">
            <div className="kpi__identity">
              <span className="kpi__label kpi__label--on-ink">Heart rate</span>
              <span className="kpi__live-chip">
                <span className="status-dot status-dot--mint" aria-hidden="true" />
                Live
              </span>
            </div>
            <button
              type="button"
              className="kpi__detail-btn"
              onClick={() => setHrDetailsOpen(true)}
              aria-label="Open heart rate sensor details"
            >
              <ArrowUpRight size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          <div className="kpi__value-row kpi__value-row--lead">
            <span className="kpi__value kpi__value--lead">{live.heartRateValid ? live.heartRate : "—"}</span>
            <span className="kpi__unit kpi__unit--on-ink">bpm</span>
          </div>
          <p className="kpi__meta kpi__meta--on-ink">
            {live.heartRateValid ? "Within resting range" : "Sensor reading unavailable"} ·{" "}
            {formatUpdatedLabel(live.updatedAt, nowMs)}
          </p>
          <div className="kpi__lead-foot">
            <span className="trend-badge trend-badge--on-ink">
              <Minus size={12} aria-hidden="true" />
              −2 bpm vs 1h avg
            </span>
          </div>
          <svg className="pulse-trace" viewBox="0 0 112 36" fill="none" aria-hidden="true">
            <path
              d="M1 20h17l5-10 7 20 6-14 5 4h19l5-7 6 11 5-4h20l4-5 5 9 5-4h6"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="180"
              className="pulse-trace__line"
            />
          </svg>
        </article>

        <article className="kpi kpi--light">
          <div className="kpi__head">
            <span className="kpi__icon-tile" aria-hidden="true">
              <Droplet size={18} strokeWidth={1.8} />
            </span>
            <span className={cx("trend-badge", live.spo2Valid ? "trend-badge--positive" : "trend-badge--negative")}>
              {live.spo2Valid ? (
                <>
                  <ArrowUpRight size={12} aria-hidden="true" />
                  Stable
                </>
              ) : (
                "Check sensor"
              )}
            </span>
          </div>
          <div className="kpi__value-row kpi__value-row--split">
            <div className="kpi__value-group">
              <span className="kpi__value">{live.spo2Valid ? live.spo2 : "—"}</span>
              <span className="kpi__unit">%</span>
            </div>
            <Sparkline values={base.spo2Series} color="#28584B" />
          </div>
          <p className="kpi__label">Oxygen saturation</p>
          <p className="kpi__meta">Up 1 pt vs 1h avg · normal 95–100%</p>
        </article>

        <article className="kpi kpi--light">
          <div className="kpi__head">
            <span className="kpi__icon-tile" aria-hidden="true">
              <Activity size={18} strokeWidth={1.8} />
            </span>
            <span className={cx("trend-badge", movementCopy.tone)}>{movementCopy.badge}</span>
          </div>
          <div className="kpi__value-row kpi__value-row--split">
            <div className="kpi__value-group">
              <span className="kpi__value kpi__value--word">{movementCopy.value}</span>
            </div>
            <Sparkline values={base.movementSeries} color="#6D8C82" />
          </div>
          <p className="kpi__label">Movement state</p>
          <p className="kpi__meta">{movementCopy.meta}</p>
        </article>

        <article className="kpi kpi--light">
          <div className="kpi__head">
            <span className="kpi__icon-tile" aria-hidden="true">
              <ShieldAlert size={18} strokeWidth={1.8} />
            </span>
            <span className={cx("trend-badge", alertsDeltaBadge.className)}>
              <AlertsDeltaIcon size={12} aria-hidden="true" />
              {alertsDeltaBadge.text}
            </span>
          </div>
          <div className="kpi__value-row">
            <div className="kpi__value-group">
              <span className="kpi__value">{alertsToday}</span>
            </div>
          </div>
          <p className="kpi__label">Alerts today</p>
          <p className="kpi__meta">
            {activeNow} active · {acknowledgedNow} acknowledged
          </p>
        </article>
      </section>

      <section className="charts-grid" aria-label="Heart rate and alert trends">
        <article className="card chart-card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Heart rate rhythm</h2>
              <p className="card__subtitle">
                Average vs resting baseline, in bpm · {range === "7d" ? "last 7 days" : "last 24 hours"}
              </p>
            </div>
            <div className="legend" aria-label="Chart legend">
              <span className="legend__item">
                <span className="legend__swatch" style={{ background: "#292633" }} aria-hidden="true" />
                Average HR
              </span>
              <span className="legend__item">
                <span className="legend__swatch" style={{ background: "#6D8C82" }} aria-hidden="true" />
                Resting baseline
              </span>
            </div>
          </header>
          <div className="chart-card__body">
            <GroupedBarChart data={base.heartRateSeries} />
          </div>
        </article>

        <article className="card chart-card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Alert mix</h2>
              <p className="card__subtitle">
                {scopedAlerts.length} {scopedAlerts.length === 1 ? "trigger" : "triggers"} in this range, grouped by
                type
              </p>
            </div>
          </header>
          <div className="chart-card__body chart-card__body--donut">
            <AlertDonut slices={alertMix} />
          </div>
        </article>
      </section>

      <section className="lower-grid" aria-label="Recent alerts and activity">
        <article className="card table-card">
          <header className="card__header table-card__header">
            <div>
              <h2 className="card__title">Recent alerts</h2>
              <p className="card__subtitle">Latest triggers and their response status</p>
            </div>
            <div className="table-card__tools">
              <label className="select-control">
                <SlidersHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
                <span className="sr-only">Filter alerts by type</span>
                <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as TypeFilter)}>
                  {TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} strokeWidth={1.9} aria-hidden="true" className="select-control__chevron" />
              </label>
              <Link href="/dashboard/alerts" className="btn btn--secondary btn--sm">
                View all
              </Link>
            </div>
          </header>
          <div className="table-card__body">
            <AlertsTable
              alerts={filteredAlerts}
              nowMs={nowMs}
              pageSize={5}
              resetKey={`${range}-${typeFilter}`}
              onAcknowledge={(alert) => updateAlertStatus(alert, "acknowledged")}
              onResolve={(alert) => updateAlertStatus(alert, "resolved")}
              emptyTitle={typeFilter === "all" ? "No alerts in this range" : "No matching alerts"}
              emptyDetail="Try a different range or alert type. New triggers will appear here automatically."
            />
          </div>
        </article>

        <article className="card activity-card">
          <header className="card__header">
            <div>
              <h2 className="card__title">Activity</h2>
              <p className="card__subtitle">Device and alert events</p>
            </div>
            <span className="live-chip">
              <span className="status-dot status-dot--success" aria-hidden="true" />
              Live
            </span>
          </header>
          <div className="activity-card__body">
            <ActivityList items={activity} nowMs={nowMs} limit={6} />
          </div>
          <footer className="activity-card__foot">
            <Link href="/dashboard/alerts" className="text-link">
              Alert history
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </footer>
        </article>
      </section>

      {hrDetailsOpen ? <HeartRateDialog onClose={() => setHrDetailsOpen(false)} /> : null}
    </div>
  );
}
