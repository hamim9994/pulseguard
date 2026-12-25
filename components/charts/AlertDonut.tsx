"use client";

import { useMemo, useState } from "react";
import { SERIES_COLORS } from "@/lib/fixtures";
import type { AlertSlice, AlertType } from "@/lib/types";

interface AlertDonutProps {
  slices: AlertSlice[];
}

const RADIUS = 72;
const CENTER = 100;

export function AlertDonut({ slices }: AlertDonutProps) {
  const [hovered, setHovered] = useState<AlertType | null>(null);
  const total = useMemo(() => slices.reduce((sum, slice) => sum + slice.count, 0), [slices]);

  const segments = useMemo(() => {
    let cursor = 0;
    return slices.map((slice) => {
      const percentage = total > 0 ? (slice.count / total) * 100 : 0;
      const start = cursor;
      cursor += percentage;
      const gap = percentage > 4 ? 1.4 : 0;
      const length = percentage > 0 ? Math.max(percentage - gap, 0.8) : 0;
      return { ...slice, percentage, start: start + gap / 2, length };
    });
  }, [slices, total]);

  const activeSlice = hovered ? segments.find((segment) => segment.type === hovered) ?? null : null;

  return (
    <div className="donut-layout">
      <div className="donut" role="img" aria-label={`${total} alerts in this range, split by trigger type.`}>
        <svg viewBox="0 0 200 200" className="donut__svg" aria-hidden="true">
          <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="none" stroke={SERIES_COLORS.track} strokeWidth="20" />
          {segments.map((segment) =>
            segment.count > 0 ? (
              <circle
                key={segment.type}
                cx={CENTER}
                cy={CENTER}
                r={RADIUS}
                fill="none"
                stroke={segment.color}
                strokeWidth={hovered === segment.type ? 25 : 20}
                pathLength={100}
                strokeDasharray={`${segment.length} ${100 - segment.length}`}
                strokeDashoffset={-segment.start}
                transform={`rotate(-90 ${CENTER} ${CENTER})`}
                className="donut__segment"
                opacity={hovered && hovered !== segment.type ? 0.32 : 1}
                onMouseEnter={() => setHovered(segment.type)}
                onMouseLeave={() => setHovered(null)}
              />
            ) : null,
          )}
        </svg>
        <div className="donut__center" aria-live="polite">
          <span className="donut__value">{activeSlice ? activeSlice.count : total}</span>
          <span className="donut__label">{activeSlice ? activeSlice.label : "alerts in range"}</span>
          {activeSlice ? (
            <span className="donut__percent">{Math.round(activeSlice.percentage)}% of total</span>
          ) : (
            <span className="donut__percent">{total === 0 ? "All clear" : "by trigger type"}</span>
          )}
        </div>
      </div>

      <ul className="donut-legend" aria-label="Alert mix breakdown">
        {segments.map((segment) => {
          const percent = total > 0 ? Math.round(segment.percentage) : 0;
          const isDimmed = hovered !== null && hovered !== segment.type;
          return (
            <li key={segment.type}>
              <button
                type="button"
                className={`donut-legend__item${hovered === segment.type ? " is-active" : ""}`}
                onMouseEnter={() => setHovered(segment.type)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(segment.type)}
                onBlur={() => setHovered((current) => (current === segment.type ? null : current))}
                aria-label={`${segment.label}: ${segment.count} alerts, ${percent} percent`}
                style={{ opacity: isDimmed ? 0.62 : 1 }}
              >
                <span className="donut-legend__dot" style={{ background: segment.color }} aria-hidden="true" />
                <span className="donut-legend__name">{segment.label}</span>
                <span className="donut-legend__count">{segment.count}</span>
                <span className="donut-legend__pct">{percent}%</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
