"use client";

import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { useToast } from "@/frontend/components/ui/toast";
import type { ProductRow } from "@/frontend/queries/inventory";
import { useUpdateProduct } from "@/frontend/queries/stock";
import { sqftPerBoxFromSize, sqftPerPieceFromBox, sqftPerPieceFromSize } from "@/shared/boxes";
import { parseQuantity } from "@/shared/inventory-upload";

const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * The tile's one unit conversion: 1 box = N pieces (and its Sq. Ft.).
 * Each tile has its own; changing it never changes the stock, which is kept
 * in pieces — only how boxes are counted and shown from now on.
 */
export function UnitConversionCard({ product: p }: { product: ProductRow }) {
  const toast = useToast();
  const update = useUpdateProduct();
  const [ppb, setPpb] = useState(p.piecesPerBox === null ? "" : String(p.piecesPerBox));
  const [spb, setSpb] = useState(p.sqftPerBox === null ? "" : String(p.sqftPerBox));
  const [error, setError] = useState<string | null>(null);

  const ppbNum = ppb.trim() ? parseQuantity(ppb) : null;
  const validPpb = ppbNum !== null && Number.isInteger(ppbNum) && ppbNum >= 1 && ppbNum <= 10000 ? ppbNum : null;
  const piece = sqftPerPieceFromSize(p.sizeLabel);
  const fromSize = sqftPerBoxFromSize(validPpb, p.sizeLabel);
  const changed = ppb !== (p.piecesPerBox === null ? "" : String(p.piecesPerBox)) || spb !== (p.sqftPerBox === null ? "" : String(p.sqftPerBox));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (ppbNum !== null && validPpb === null) return setError("Pieces in a box must be a whole number from 1 to 10,000.");
    const spbNum = spb.trim() ? parseQuantity(spb) : null;
    if (spbNum !== null && (Number.isNaN(spbNum) || spbNum <= 0)) return setError("Sq. Ft. in a box must be more than 0.");
    if (spbNum !== null && validPpb === null) return setError("Enter the pieces in a box first.");
    // Sq. Ft. stays linked to the size when no box area is typed.
    const area = spbNum ?? fromSize;
    try {
      await update.mutateAsync({
        id: p.id,
        patch: {
          pieces_per_box: validPpb,
          sqft_per_box: validPpb ? area : null,
          sqft_per_piece: sqftPerPieceFromBox(validPpb, area) ?? p.sqftPerPiece,
        },
      });
      if (validPpb && spbNum === null && area) setSpb(String(area));
      toast.success(validPpb ? `${p.tileCode}: 1 box = ${validPpb} pieces saved.` : `${p.tileCode}: box conversion removed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Unit conversion</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex flex-col gap-4" noValidate>
          <p className="text-sm text-muted">
            This tile&apos;s own box size. Stock is kept in pieces, so changing it only changes how boxes are counted from now on.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="uc-ppb" label="1 box = how many pieces?">
              <Input id="uc-ppb" className="h-12 text-base" inputMode="numeric" placeholder="e.g. 6" value={ppb} onChange={(e) => setPpb(e.target.value)} />
            </Field>
            <Field
              id="uc-spb"
              label="1 box = how many Sq. Ft.?"
              hint={fromSize ? `From size ${p.sizeLabel}: ${fmt(fromSize)} sq ft (${fmt(piece!)} a piece). Leave empty to use it.` : "As printed on the box."}
            >
              <Input
                id="uc-spb"
                className="h-12 text-base"
                inputMode="decimal"
                placeholder={fromSize ? fmt(fromSize) : "e.g. 15.5"}
                value={spb}
                onChange={(e) => setSpb(e.target.value)}
              />
            </Field>
          </div>
          {fromSize && spb.trim() && Number(spb) !== fromSize && (
            <p className="text-sm text-warning">
              Differs from the size ({fmt(fromSize)} sq ft).{" "}
              <button type="button" className="font-medium underline" onClick={() => setSpb(String(fromSize))}>
                Use the size
              </button>
            </p>
          )}
          {validPpb && (
            <p className="rounded-control bg-surface-muted px-3 py-2 font-medium">
              1 box = {validPpb} pieces
              {spb.trim() || fromSize ? ` = ${fmt(spb.trim() ? Number(spb) : fromSize!)} sq ft` : ""}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="self-start" loading={update.isPending} disabled={!changed}>
            Save conversion
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
