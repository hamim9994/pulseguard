"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, ChevronLeft, ChevronRight, Eye, X } from "lucide-react";
import { StatusPill } from "@/components/ui/StatusPill";
import { Avatar } from "@/components/ui/Avatar";
import { ALERT_TYPE_META } from "@/lib/fixtures";
import { cx, formatDateTime, formatRelative } from "@/lib/format";
import type { AlertRecord, AlertStatus } from "@/lib/types";

interface AlertsTableProps {
  alerts: AlertRecord[];
  nowMs: number;
  pageSize?: number;
  resetKey?: string | number;
  focusId?: string | null;
  onAcknowledge?: (alert: AlertRecord) => void | Promise<void>;
  onResolve?: (alert: AlertRecord) => void | Promise<void>;
  emptyTitle?: string;
  emptyDetail?: string;
}

function buildPages(current: number, total: number): Array<number | "gap"> {
  if (total <= 5) return Array.from({ length: total }, (_, index) => index + 1);
  const pages: Array<number | "gap"> = [1];
  if (current > 3) pages.push("gap");
  for (let page = Math.max(2, current - 1); page <= Math.min(total - 1, current + 1); page += 1) {
    pages.push(page);
  }
  if (current < total - 2) pages.push("gap");
  pages.push(total);
  return pages;
}

interface DetailDialogProps {
  alert: AlertRecord;
  nowMs: number;
  onClose: () => void;
  onAcknowledge?: (alert: AlertRecord) => void | Promise<void>;
  onResolve?: (alert: AlertRecord) => void | Promise<void>;
}

function AlertDetailDialog({ alert, nowMs, onClose, onAcknowledge, onResolve }: DetailDialogProps) {
  const meta = ALERT_TYPE_META[alert.type];
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => closeRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  const timeline: Array<{ label: string; value: string }> = [
    { label: "Triggered", value: `${formatDateTime(alert.triggeredAt)} · ${formatRelative(alert.triggeredAt, nowMs)}` },
  ];
  if (alert.acknowledgedAt) {
    timeline.push({ label: "Acknowledged", value: formatDateTime(alert.acknowledgedAt) });
  }
  if (alert.resolvedAt) {
    timeline.push({ label: "Resolved", value: formatDateTime(alert.resolvedAt) });
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="detail-dialog" role="dialog" aria-modal="true" aria-labelledby="alert-detail-title">
        <div className="detail-dialog__head">
          <div>
            <p className="eyebrow">Alert details</p>
            <h2 id="alert-detail-title" className="detail-dialog__title">
              {meta.label}
            </h2>
          </div>
          <button ref={closeRef} type="button" className="icon-btn icon-btn--quiet" onClick={onClose} aria-label="Close alert details">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="detail-dialog__status-row">
          <div className="detail-dialog__person">
            <Avatar initials={alert.patientInitials} size="sm" />
            <div>
              <p className="detail-dialog__person-name">{alert.patientName}</p>
              <p className="detail-dialog__person-meta">{alert.deviceName}</p>
            </div>
          </div>
          <StatusPill status={alert.status} />
        </div>

        <div className="detail-dialog__vitals">
          <div>
            <span className="detail-vital__label">Heart rate</span>
            <span className="detail-vital__value">
              {alert.heartRate} <small>bpm</small>
            </span>
          </div>
          <div>
            <span className="detail-vital__label">SpO₂</span>
            <span className="detail-vital__value">
              {alert.spo2} <small>%</small>
            </span>
          </div>
          <div>
            <span className="detail-vital__label">{alert.impactG ? "Impact" : "Trigger"}</span>
            <span className="detail-vital__value">
              {alert.impactG ? `${alert.impactG.toFixed(1)} g` : meta.shortLabel}
            </span>
          </div>
        </div>

        <p className="detail-dialog__note">{alert.note}</p>

        <dl className="detail-dialog__timeline">
          {timeline.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>

        <div className="detail-dialog__actions">
          <button type="button" className="btn btn--secondary btn--md" onClick={onClose}>
            Close
          </button>
          {alert.status === "active" && onAcknowledge ? (
            <button
              type="button"
              className="btn btn--primary btn--md"
              onClick={() => {
                void onAcknowledge(alert);
                onClose();
              }}
            >
              <Check size={16} aria-hidden="true" />
              Acknowledge
            </button>
          ) : null}
          {alert.status !== "resolved" && onResolve ? (
            <button
              type="button"
              className="btn btn--primary btn--md"
              onClick={() => {
                void onResolve(alert);
                onClose();
              }}
            >
              <CheckCheck size={16} aria-hidden="true" />
              Resolve
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function AlertsTable({
  alerts,
  nowMs,
  pageSize = 5,
  resetKey,
  focusId,
  onAcknowledge,
  onResolve,
  emptyTitle = "No alerts in this view",
  emptyDetail = "Try another filter or range. New triggers will appear here automatically.",
}: AlertsTableProps) {
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const handledFocusRef = useRef<string | null>(null);

  const totalPages = Math.max(1, Math.ceil(alerts.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  useEffect(() => {
    if (!focusId || handledFocusRef.current === focusId) return;
    if (!alerts.some((alert) => alert.id === focusId)) return;
    handledFocusRef.current = focusId;
    setDetailId(focusId);
  }, [alerts, focusId]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const safePage = Math.min(page, totalPages);
  const pageAlerts = useMemo(
    () => alerts.slice((safePage - 1) * pageSize, safePage * pageSize),
    [alerts, pageSize, safePage],
  );
  const allOnPageSelected = pageAlerts.length > 0 && pageAlerts.every((alert) => selectedIds.has(alert.id));
  const someOnPageSelected = pageAlerts.some((alert) => selectedIds.has(alert.id));
  const detailAlert = detailId ? alerts.find((alert) => alert.id === detailId) ?? null : null;

  const toggleRow = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePage = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allOnPageSelected) {
        for (const alert of pageAlerts) next.delete(alert.id);
      } else {
        for (const alert of pageAlerts) next.add(alert.id);
      }
      return next;
    });
  };

  const startIndex = alerts.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(alerts.length, safePage * pageSize);
  const pages = buildPages(safePage, totalPages);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someOnPageSelected && !allOnPageSelected;
    }
  }, [someOnPageSelected, allOnPageSelected]);

  const updateStatus = (alert: AlertRecord, status: AlertStatus) => {
    if (status === "acknowledged") void onAcknowledge?.(alert);
    else void onResolve?.(alert);
  };

  return (
    <>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col" className="data-table__check">
                <input
                  ref={headerCheckboxRef}
                  type="checkbox"
                  className="checkbox"
                  checked={allOnPageSelected}
                  onChange={togglePage}
                  aria-label="Select all alerts on this page"
                  disabled={pageAlerts.length === 0}
                />
              </th>
              <th scope="col">Alert</th>
              <th scope="col">Vitals</th>
              <th scope="col">Time</th>
              <th scope="col">Status</th>
              <th scope="col" className="data-table__actions-head">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {pageAlerts.length === 0 ? (
              <tr>
                <td colSpan={6} className="data-table__empty">
                  <p className="data-table__empty-title">{emptyTitle}</p>
                  <p className="data-table__empty-detail">{emptyDetail}</p>
                </td>
              </tr>
            ) : (
              pageAlerts.map((alert) => {
                const meta = ALERT_TYPE_META[alert.type];
                const selected = selectedIds.has(alert.id);
                return (
                  <tr key={alert.id} className={cx(selected && "is-selected")}>
                    <td className="data-table__check">
                      <input
                        type="checkbox"
                        className="checkbox"
                        checked={selected}
                        onChange={() => toggleRow(alert.id)}
                        aria-label={`Select ${meta.label} alert from ${formatDateTime(alert.triggeredAt)}`}
                      />
                    </td>
                    <td>
                      <div className="alert-cell">
                        <Avatar initials={alert.patientInitials} size="sm" />
                        <div className="alert-cell__copy">
                          <p className="alert-cell__title">{meta.label}</p>
                          <p className="alert-cell__summary">{alert.summary}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="vitals-cell">
                        <span className="vitals-cell__primary">{alert.heartRate} bpm</span>
                        <span className="vitals-cell__secondary">{alert.spo2}% SpO₂</span>
                      </div>
                    </td>
                    <td>
                      <div className="time-cell">
                        <span className="time-cell__relative">{formatRelative(alert.triggeredAt, nowMs)}</span>
                        <span className="time-cell__absolute">{formatDateTime(alert.triggeredAt)}</span>
                      </div>
                    </td>
                    <td>
                      <StatusPill status={alert.status} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="row-action"
                          onClick={() => setDetailId(alert.id)}
                          aria-label={`View details for ${meta.label} alert`}
                          title="View details"
                        >
                          <Eye size={16} aria-hidden="true" />
                        </button>
                        {alert.status === "active" ? (
                          <button
                            type="button"
                            className="row-action"
                            onClick={() => updateStatus(alert, "acknowledged")}
                            aria-label={`Acknowledge ${meta.label} alert`}
                            title="Acknowledge"
                          >
                            <Check size={16} aria-hidden="true" />
                          </button>
                        ) : null}
                        {alert.status !== "resolved" ? (
                          <button
                            type="button"
                            className="row-action"
                            onClick={() => updateStatus(alert, "resolved")}
                            aria-label={`Resolve ${meta.label} alert`}
                            title="Resolve"
                          >
                            <CheckCheck size={16} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="table-foot">
        <p className="table-foot__count">
          {alerts.length === 0 ? "No alerts" : `Showing ${startIndex}–${endIndex} of ${alerts.length} alerts`}
          {selectedIds.size > 0 ? <span className="table-foot__selected"> · {selectedIds.size} selected</span> : null}
        </p>
        {totalPages > 1 ? (
          <nav className="pagination" aria-label="Alerts pagination">
            <button
              type="button"
              className="page-btn page-btn--arrow"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={safePage === 1}
              aria-label="Previous page"
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            {pages.map((item, index) =>
              item === "gap" ? (
                <span key={`gap-${index}`} className="page-gap" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  className={cx("page-btn", item === safePage && "is-current")}
                  onClick={() => setPage(item)}
                  aria-label={`Page ${item}`}
                  aria-current={item === safePage ? "page" : undefined}
                >
                  {item}
                </button>
              ),
            )}
            <button
              type="button"
              className="page-btn page-btn--arrow"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={safePage === totalPages}
              aria-label="Next page"
            >
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </nav>
        ) : null}
      </div>

      {detailAlert ? (
        <AlertDetailDialog
          alert={detailAlert}
          nowMs={nowMs}
          onClose={() => setDetailId(null)}
          onAcknowledge={onAcknowledge}
          onResolve={onResolve}
        />
      ) : null}
    </>
  );
}
