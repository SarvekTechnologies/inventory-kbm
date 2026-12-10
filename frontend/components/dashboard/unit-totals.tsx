"use client";

import { formatBoxParts } from "@/shared/boxes";
import { formatNumber } from "@/shared/catalog";

interface UnitTotalsProps {
  boxes: number;
  loosePieces?: number;
  pieceOnly?: number;
  bags?: number;
  inline?: boolean;
}

/**
 * Formats company/summary stock in full boxes + loose pieces, plus separate
 * lines for Piece-only and Bag products. Shows "0" when all quantities are 0.
 */
export function UnitTotals({ boxes, loosePieces = 0, pieceOnly = 0, bags = 0, inline = false }: UnitTotalsProps) {
  const boxText = formatBoxParts(boxes, loosePieces);
  const parts = [
    boxText || null,
    pieceOnly > 0 ? `${formatNumber(pieceOnly)} ${boxText ? "single pcs" : pieceOnly === 1 ? "pc" : "pcs"}` : null,
    bags > 0 ? `${formatNumber(bags)} ${bags === 1 ? "bag" : "bags"}` : null,
  ].filter((p): p is string => Boolean(p));

  if (parts.length === 0) return <>0</>;
  if (inline) return <>{parts.join(" · ")}</>;
  return (
    <>
      {parts.map((part) => (
        <span key={part} className="block whitespace-nowrap">
          {part}
        </span>
      ))}
    </>
  );
}
