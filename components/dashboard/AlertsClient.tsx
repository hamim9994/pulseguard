"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, Download, ExternalLink, Search, SlidersHorizontal } from "lucide-react";
import { AlertsTable } from "@/components/dashboard/AlertsTable";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import { ALERT_TYPE_META, buildDemoAlerts } from "@/lib/fixtures";
import { cx, toCsv } from "@/lib/format";
import type { AlertRecord, AlertStatus, AlertType } from "@/lib/types";

type StatusFilter = "all" | AlertStatus;
type TypeFilter = "all" | AlertType;

const STATUS_TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All alerts" },
  { value: "active", label: "Active" },
  { value: "acknowledged", label: "Acknowledged" },
  { value: "resolved", label: "Resolved" },
];

const TYPE_OPTIONS: Array<{ value: TypeFilter; label: string }> = [
  { value: "all", label: "All types" },
  { value: "fall", label: "Falls" },
  { value: "low_spo2", label: "Low SpO₂" },
  { value: "abnormal_hr", label: "Abnormal HR" },
  { value: "button", label: "SOS button" },
];

export function AlertsClient({ initialNowMs }: { initialNowMs: number }) {
  const { nowMs, device, pushToast, dataMode } = useAlertCenter();
  const searchParams = useSearchParams();
  const focusId = searchParams.get("focus");
  const [alerts, setAlerts] = useState<AlertRecord[]>(() => buildDemoAlerts(initialNowMs, device));
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (dataMode !== "live") return;
    let cancelled = false;
    fetch("/api/alerts?range=7d")
      .then(async (response) => {
        if (!response.ok) throw new Error(`Alerts request failed (${response.status})`);
        return (await response.json()) as { alerts?: AlertRecord[] } | AlertRecord[];
      })
      .then((payload) => {
        if (cancelled) return;
        const list = Array.isArray(payload) ? payload : payload.alerts ?? [];
        setAlerts(list);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          pushToast({
            tone: "error",
            title: "Could not load alerts",
            detail: error instanceof Error ? error.message : "Check the database connection.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dataMode, pushToast]);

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

  const counts = useMemo(
    () => ({
      all: alerts.length,
      active: alerts.filter((alert) => alert.status === "active").length,
      acknowledged: alerts.filter((alert) => alert.status === "acknowledged").length,
      resolved: alerts.filter((alert) => alert.status === "resolved").length,
    }),
    [alerts],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return alerts.filter((alert) => {
      if (statusFilter !== "all" && alert.status !== statusFilter) return false;
      if (typeFilter !== "all" && alert.type !== typeFilter) return false;
      if (!needle) return true;
      const haystack = `${ALERT_TYPE_META[alert.type].label} ${alert.summary} ${alert.note} ${alert.status} ${alert.id}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [alerts, query, statusFilter, typeFilter]);

  const updateAlertStatus = useCallback(
    async (alert: AlertRecord, status: "acknowledged" | "resolved") => {
      if (dataMode === "live") {
        try {
          const response = await fetch(
            `/api/alerts/${encodeURIComponent(alert.id)}/${status === "acknowledged" ? "acknowledge" : "resolve"}`,
            { method: "POST" },
          );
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
    const rows = filtered.map((alert) => ({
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
    anchor.download = "pulseguard-alert-history.csv";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    pushToast({ tone: "success", title: "Alert history exported", detail: `${rows.length} rows saved as CSV.` });
  };

  const hasFilters = statusFilter !== "all" || typeFilter !== "all" || query.trim().length > 0;

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-head__copy">
          <h2 className="page-title">Alert history</h2>
          <p className="page-subtitle">
            Review every trigger from {device.name}, acknowledge active events and close resolved incidents.
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn--secondary btn--md" onClick={handleExport}>
            <Download size={15} aria-hidden="true" />
            Export CSV
          </button>
          <Link href={`/live/${device.publicId}`} target="_blank" rel="noreferrer" className="btn btn--primary btn--md">
            <ExternalLink size={15} aria-hidden="true" />
            Live page
          </Link>
        </div>
      </div>

      <section className="alerts-summary" aria-label="Alert status summary">
        <div className="summary-tile">
          <span className="summary-tile__label">Active now</span>
          <span className="summary-tile__value">{counts.active}</span>
          <span className="summary-tile__meta">Needs acknowledgement</span>
        </div>
        <div className="summary-tile">
          <span className="summary-tile__label">Acknowledged</span>
          <span className="summary-tile__value">{counts.acknowledged}</span>
          <span className="summary-tile__meta">Open until resolved</span>
        </div>
        <div className="summary-tile">
          <span className="summary-tile__label">Resolved</span>
          <span className="summary-tile__value">{counts.resolved}</span>
          <span className="summary-tile__meta">Closed in the last 7 days</span>
        </div>
        <div className="summary-tile summary-tile--quiet">
          <span className="summary-tile__label">Total logged</span>
          <span className="summary-tile__value">{counts.all}</span>
          <span className="summary-tile__meta">Last 7 days</span>
        </div>
      </section>

      <article className="card table-card table-card--page">
        <header className="card__header table-card__header">
          <div>
            <h2 className="card__title">All alerts</h2>
            <p className="card__subtitle">
              {filtered.length} {filtered.length === 1 ? "result" : "results"}
              {hasFilters ? " match your filters" : " in the last 7 days"}
            </p>
          </div>
          <div className="table-card__tools">
            <label className="search-field">
              <Search size={15} strokeWidth={1.9} aria-hidden="true" />
              <span className="sr-only">Search alerts</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search alerts…"
              />
            </label>
            <label className="select-control">
              <SlidersHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
              <span className="sr-only">Filter by alert type</span>
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as TypeFilter)}>
                {TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} strokeWidth={1.9} aria-hidden="true" className="select-control__chevron" />
            </label>
          </div>
        </header>

        <div className="alerts-toolbar">
          <div className="filter-tabs" role="tablist" aria-label="Filter alerts by status">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.value}
                className={cx("filter-tab", statusFilter === tab.value && "is-active")}
                onClick={() => setStatusFilter(tab.value)}
              >
                {tab.label}
                <span className="filter-tab__count">{counts[tab.value]}</span>
              </button>
            ))}
          </div>
          {hasFilters ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setStatusFilter("all");
                setTypeFilter("all");
                setQuery("");
              }}
            >
              Clear filters
            </button>
          ) : (
            <span className="alerts-toolbar__hint">Sorted newest first</span>
          )}
        </div>

        <div className="table-card__body">
          <AlertsTable
            alerts={filtered}
            nowMs={nowMs}
            pageSize={8}
            resetKey={`${statusFilter}-${typeFilter}-${query.trim().toLowerCase()}`}
            focusId={focusId}
            onAcknowledge={(alert) => updateAlertStatus(alert, "acknowledged")}
            onResolve={(alert) => updateAlertStatus(alert, "resolved")}
            emptyTitle="No alerts match these filters"
            emptyDetail="Clear the filters or search for a different term to see more alerts."
          />
        </div>
      </article>
    </div>
  );
}
