"use client";

import { useState } from "react";
import { axisLabel, columnPath, dayLabel, niceTicks, useWidth } from "./chart-utils";

export interface TimeSeries {
  key: string;
  label: string;
  color: string; // CSS var reference
  values: number[];
}

interface Props {
  days: string[]; // dateKeys
  series: TimeSeries[];
  kind: "columns" | "lines";
  format: (v: number) => string;
  ariaLabel: string;
}

const H = 200;
const M = { top: 12, right: 44, bottom: 24, left: 44 };

/**
 * Daily chart: one series as columns, or several as 2px lines. Recessive
 * hairline grid, one y-axis, hover/focus tooltip (crosshair for lines),
 * legend + end labels when there is more than one series.
 */
export function TimeChart({ days, series, kind, format, ariaLabel }: Props) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1]!;
  const plotW = Math.max(0, width - M.left - M.right);
  const plotH = H - M.top - M.bottom;
  const band = days.length ? plotW / days.length : 0;
  const x = (i: number) => M.left + band * i + band / 2;
  const y = (v: number) => M.top + plotH - (top > 0 ? (v / top) * plotH : 0);
  const labelEvery = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(plotW / 56))));
  const multi = series.length > 1;

  function onMove(e: React.MouseEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left) / band);
    setHover(i >= 0 && i < days.length ? i : null);
  }

  return (
    <div className="flex flex-col gap-2">
      {multi && (
        <ul className="flex flex-wrap gap-4 text-xs text-muted" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} aria-hidden />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="relative w-full">
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={ariaLabel} className="block">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth={1} />
                <text x={M.left - 6} y={y(t)} dominantBaseline="central" textAnchor="end" className="tabular fill-[var(--muted)] text-[10px]">
                  {axisLabel(t)}
                </text>
              </g>
            ))}
            <line x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} stroke="var(--chart-axis)" strokeWidth={1} />
            {days.map((d, i) =>
              i % labelEvery === 0 ? (
                <text key={d} x={x(i)} y={H - 6} textAnchor="middle" className="fill-[var(--muted)] text-[10px]">
                  {dayLabel(d)}
                </text>
              ) : null,
            )}

            {kind === "columns"
              ? series[0]!.values.map((v, i) => {
                  const w = Math.min(24, band * 0.6);
                  return (
                    <path
                      key={i}
                      d={columnPath(x(i) - w / 2, y(v), w, y(0) - y(v))}
                      fill={series[0]!.color}
                      opacity={hover === null || hover === i ? 1 : 0.55}
                    />
                  );
                })
              : series.map((s) => (
                  <g key={s.key}>
                    <polyline
                      points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    {s.values.length > 0 && (
                      <>
                        <circle cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1]!)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                        <text
                          x={x(s.values.length - 1) + 8}
                          y={y(s.values[s.values.length - 1]!)}
                          dominantBaseline="central"
                          className="fill-[var(--muted)] text-[10px]"
                        >
                          {s.label}
                        </text>
                      </>
                    )}
                  </g>
                ))}

            {kind === "lines" && hover !== null && (
              <g pointerEvents="none">
                <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={y(0)} stroke="var(--chart-axis)" strokeWidth={1} />
                {series.map((s) => (
                  <circle key={s.key} cx={x(hover)} cy={y(s.values[hover]!)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                ))}
              </g>
            )}

            {/* Hit area larger than the marks. */}
            <rect
              x={M.left}
              y={M.top}
              width={plotW}
              height={plotH}
              fill="transparent"
              onMouseMove={onMove}
              onMouseLeave={() => setHover(null)}
            />
            {/* Keyboard access: one focus stop per day. */}
            {days.map((d, i) => (
              <rect
                key={`f-${d}`}
                x={M.left + band * i}
                y={M.top}
                width={band}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${dayLabel(d)}: ${series.map((s) => `${s.label} ${format(s.values[i]!)}`).join(", ")}`}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                pointerEvents="none"
                className="outline-none focus-visible:stroke-[var(--ring)]"
              />
            ))}
          </svg>
        )}
        {hover !== null && width > 0 && (
          <div
            role="status"
            className="pointer-events-none absolute top-0 z-10 rounded-control border border-border bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(Math.max(0, x(hover) - 70), width - 150), minWidth: 140 }}
          >
            <p className="mb-1 font-medium">{dayLabel(days[hover]!)}</p>
            {series.map((s) => (
              <p key={s.key} className="flex items-center justify-between gap-3 text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                  {s.label}
                </span>
                <span className="tabular text-foreground">{format(s.values[hover]!)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
