"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SERIES_COLORS } from "@/lib/fixtures";
import type { HeartRatePoint } from "@/lib/types";

interface GroupedBarChartProps {
  data: HeartRatePoint[];
  seriesLabels?: { primary: string; secondary: string };
}

const Y_MAX = 100;
const TICKS = [0, 25, 50, 75, 100];

function barPath(x: number, y: number, width: number, height: number, radius = 4): string {
  const r = Math.min(radius, width / 2, Math.max(height, 0));
  return [
    `M ${x} ${y + height}`,
    `V ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `H ${x + width - r}`,
    `Q ${x + width} ${y} ${x + width} ${y + r}`,
    `V ${y + height}`,
    "Z",
  ].join(" ");
}

export function GroupedBarChart({
  data,
  seriesLabels = { primary: "Average HR", secondary: "Resting baseline" },
}: GroupedBarChartProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const nextWidth = Math.round(entries[0]?.contentRect.width ?? 720);
      if (nextWidth > 0) setWidth(nextWidth);
    });
    observer.observe(element);
    setWidth(Math.round(element.getBoundingClientRect().width) || 720);
    return () => observer.disconnect();
  }, []);

  const compact = width < 460;
  const height = compact ? 244 : 292;
  const margin = useMemo(
    () => ({ top: 16, right: compact ? 4 : 8, bottom: 32, left: compact ? 28 : 36 }),
    [compact],
  );
  const plotW = Math.max(120, width - margin.left - margin.right);
  const plotH = height - margin.top - margin.bottom;

  const layout = useMemo(() => {
    const groupWidth = plotW / Math.max(data.length, 1);
    const barWidth = Math.min(compact ? 12 : 17, Math.max(7, groupWidth * 0.18));
    const gap = Math.min(compact ? 4 : 6, barWidth * 0.36);
    const pairWidth = barWidth * 2 + gap;
    return { groupWidth, barWidth, gap, pairWidth };
  }, [compact, data.length, plotW]);

  const hoveredPoint = hovered !== null ? data[hovered] : null;
  let tooltipStyle: React.CSSProperties | undefined;
  let tooltipAlign = "";
  if (hovered !== null && hoveredPoint) {
    const rawPct = ((margin.left + layout.groupWidth * (hovered + 0.5)) / width) * 100;
    const topY = margin.top + plotH * (1 - Math.max(hoveredPoint.average, hoveredPoint.resting) / Y_MAX);
    tooltipStyle = { left: `${rawPct}%`, top: `${(topY / height) * 100}%` };
    tooltipAlign = rawPct < 24 ? "is-left" : rawPct > 76 ? "is-right" : "";
  }

  return (
    <figure className="bar-figure">
      <div className="bar-chart" ref={wrapRef} onMouseLeave={() => setHovered(null)}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="bar-chart__svg"
          role="img"
          aria-label={`${seriesLabels.primary} and ${seriesLabels.secondary} grouped by period, in beats per minute.`}
        >
          {TICKS.map((tick) => {
            const y = margin.top + plotH * (1 - tick / Y_MAX);
            return (
              <g key={tick}>
                <line
                  x1={margin.left}
                  x2={width - margin.right}
                  y1={y}
                  y2={y}
                  stroke={tick === 0 ? "#DDD8D6" : "#EEEAE9"}
                  strokeWidth="1"
                />
                <text x={margin.left - 8} y={y + 3.5} textAnchor="end" className="bar-chart__tick">
                  {tick}
                </text>
              </g>
            );
          })}

          {data.map((point, index) => {
            const groupX = margin.left + layout.groupWidth * index;
            const centerX = groupX + layout.groupWidth / 2;
            const avgHeight = (point.average / Y_MAX) * plotH;
            const restHeight = (point.resting / Y_MAX) * plotH;
            const avgX = centerX - layout.pairWidth / 2;
            const restX = avgX + layout.barWidth + layout.gap;
            const baseY = margin.top + plotH;
            const isHovered = hovered === index;
            const dimmed = hovered !== null && !isHovered;
            return (
              <g
                key={`${point.label}-${index}`}
                className="bar-chart__group"
                tabIndex={0}
                role="button"
                aria-label={`${point.fullLabel}: ${seriesLabels.primary} ${point.average} bpm, ${seriesLabels.secondary} ${point.resting} bpm, ${point.samples} samples.`}
                onMouseEnter={() => setHovered(index)}
                onFocus={() => setHovered(index)}
                onBlur={() => setHovered((current) => (current === index ? null : current))}
                style={{ opacity: dimmed ? 0.48 : 1, transition: "opacity 140ms ease" }}
              >
                <rect
                  x={groupX + 3}
                  y={margin.top - 2}
                  width={Math.max(layout.groupWidth - 6, 4)}
                  height={plotH + 4}
                  rx="7"
                  fill={isHovered ? "#F8F6F5" : "transparent"}
                />
                <path
                  d={barPath(avgX, baseY - avgHeight, layout.barWidth, avgHeight, compact ? 3 : 4)}
                  fill={SERIES_COLORS.graphite}
                />
                <path
                  d={barPath(restX, baseY - restHeight, layout.barWidth, restHeight, compact ? 3 : 4)}
                  fill={SERIES_COLORS.sage}
                />
                <text
                  x={centerX}
                  y={height - 9}
                  textAnchor="middle"
                  className="bar-chart__label"
                  style={{ fontWeight: isHovered ? 700 : 500, fill: isHovered ? "#201D25" : "#68636D" }}
                >
                  {point.label}
                </text>
                <rect
                  x={groupX}
                  y={margin.top - 4}
                  width={layout.groupWidth}
                  height={plotH + 36}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>

        {hoveredPoint && hovered !== null ? (
          <div className={`chart-tooltip ${tooltipAlign}`} style={tooltipStyle} role="status">
            <p className="chart-tooltip__label">{hoveredPoint.fullLabel}</p>
            <div className="chart-tooltip__row">
              <span className="chart-tooltip__dot" style={{ background: "#FFFFFF" }} />
              <span>{seriesLabels.primary}</span>
              <strong>{hoveredPoint.average} bpm</strong>
            </div>
            <div className="chart-tooltip__row">
              <span className="chart-tooltip__dot" style={{ background: SERIES_COLORS.sage }} />
              <span>{seriesLabels.secondary}</span>
              <strong>{hoveredPoint.resting} bpm</strong>
            </div>
            <p className="chart-tooltip__foot">{hoveredPoint.samples.toLocaleString("en-GB")} samples</p>
            <span className="chart-tooltip__pointer" aria-hidden="true" />
          </div>
        ) : null}
      </div>

      <figcaption className="sr-only">
        <table>
          <caption>Heart rate by period in beats per minute</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">{seriesLabels.primary}</th>
              <th scope="col">{seriesLabels.secondary}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((point, index) => (
              <tr key={`${point.label}-${index}`}>
                <th scope="row">{point.fullLabel}</th>
                <td>{point.average}</td>
                <td>{point.resting}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}
