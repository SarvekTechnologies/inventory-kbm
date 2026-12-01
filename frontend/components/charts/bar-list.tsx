"use client";

import { barPath, useWidth } from "./chart-utils";

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  display: string;
}

/**
 * Horizontal bars, single series (one hue, no legend — the card title names
 * it). ≤ 24px thick, 4px rounded data-end, value at the tip.
 */
export function BarList({ data, ariaLabel }: { data: BarDatum[]; ariaLabel: string }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const max = Math.max(...data.map((d) => d.value), 0);
  const labelW = Math.min(140, Math.max(80, width * 0.32));
  const valueW = 92;
  const plotW = Math.max(0, width - labelW - valueW - 8);
  const rowH = 32;
  const barH = 16;

  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <svg width={width} height={data.length * rowH} role="img" aria-label={ariaLabel} className="block overflow-visible">
          <line x1={labelW} x2={labelW} y1={0} y2={data.length * rowH} stroke="var(--chart-axis)" strokeWidth={1} />
          {data.map((d, i) => {
            const w = max > 0 ? (d.value / max) * plotW : 0;
            const y = i * rowH + (rowH - barH) / 2;
            return (
              <g key={d.key}>
                <title>{`${d.label}: ${d.display}`}</title>
                <text x={labelW - 8} y={i * rowH + rowH / 2} dominantBaseline="central" textAnchor="end" className="fill-[var(--foreground)] text-xs">
                  {d.label.length > 18 ? `${d.label.slice(0, 17)}…` : d.label}
                </text>
                <path d={barPath(labelW, y, Math.max(w, d.value > 0 ? 2 : 0), barH)} fill="var(--series-1)" />
                <text x={labelW + w + 6} y={i * rowH + rowH / 2} dominantBaseline="central" className="tabular fill-[var(--muted)] text-xs">
                  {d.display}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
