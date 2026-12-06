"use client";

import { useState } from "react";
import { ChoiceButtons } from "@/frontend/components/inventory-add/choice-buttons";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { useToast } from "@/frontend/components/ui/toast";
import type { ProductRow } from "@/frontend/queries/inventory";
import { useUpdateProduct } from "@/frontend/queries/stock";
import { sqftPerBoxFromSize, sqftPerPieceFromBox, sqftPerPieceFromSize } from "@/shared/boxes";
import { parseQuantity } from "@/shared/inventory-upload";
import { SETUP_LABEL, setupToColumns, unitSetup, type EntryUnit } from "@/shared/units";

const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * How this product is counted: Piece, Box or Bag. Only Box can also count
 * pieces, and only if the admin turns it on and says how many pieces one box
 * holds (each product has its own number). Sq. Ft. per box is information.
 *
 * Piece only ↔ Box + Piece keeps the stock in pieces, so it can change any
 * time. Any other change alters what the stored numbers mean, so the
 * database allows it only while the product has no stock.
 */
export function UnitConversionCard({ product: p }: { product: ProductRow }) {
  const toast = useToast();
  const update = useUpdateProduct();
  const current = unitSetup(p);
  const [main, setMain] = useState<EntryUnit>(current === "box_piece" || current === "box" ? "box" : current === "bag" ? "bag" : "piece");
  const [withPieces, setWithPieces] = useState(current === "box_piece");
  const [ppb, setPpb] = useState(p.piecesPerBox === null ? "" : String(p.piecesPerBox));
  const [spb, setSpb] = useState(p.sqftPerBox === null ? "" : String(p.sqftPerBox));
  const [error, setError] = useState<string | null>(null);

  const setup = main === "box" ? (withPieces ? "box_piece" : "box") : main;
  const ppbNum = ppb.trim() ? parseQuantity(ppb) : null;
  const validPpb = ppbNum !== null && Number.isInteger(ppbNum) && ppbNum >= 1 && ppbNum <= 10000 ? ppbNum : null;
  const piece = sqftPerPieceFromSize(p.sizeLabel);
  const fromSize = setup === "box_piece" ? sqftPerBoxFromSize(validPpb, p.sizeLabel) : null;
  const storedIn = (s: string) => (s === "box_piece" || s === "piece" ? "piece" : s);
  const storageChanges = storedIn(setup) !== storedIn(current);
  const hasStock = p.totalQty !== 0 || p.displayTotal !== 0 || p.damagedTotal !== 0;
  const changed =
    setup !== current ||
    (setup === "box_piece" && ppb !== (p.piecesPerBox === null ? "" : String(p.piecesPerBox))) ||
    (main === "box" && spb !== (p.sqftPerBox === null ? "" : String(p.sqftPerBox)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (storageChanges && hasStock)
      return setError(`Changing from ${SETUP_LABEL[current]} to ${SETUP_LABEL[setup]} changes how the stock is stored. Bring the stock (good, display and damaged) to 0 first.`);
    if (setup === "box_piece" && validPpb === null) return setError("Enter how many pieces one box holds (a whole number from 1 to 10,000).");
    const spbNum = main === "box" && spb.trim() ? parseQuantity(spb) : null;
    if (spbNum !== null && (Number.isNaN(spbNum) || spbNum <= 0)) return setError("Sq. Ft. per box must be more than 0.");
    // Box + Piece: Sq. Ft. stays linked to the size when no box area is typed.
    const area = setup === "box_piece" ? (spbNum ?? fromSize) : setup === "box" ? spbNum : null;
    const cols = setupToColumns(setup, validPpb);
    try {
      await update.mutateAsync({
        id: p.id,
        patch: {
          ...cols,
          sqft_per_box: area,
          sqft_per_piece: setup === "box_piece" ? (sqftPerPieceFromBox(validPpb, area) ?? p.sqftPerPiece) : p.sqftPerPiece,
        },
      });
      if (setup === "box_piece" && spbNum === null && area) setSpb(String(area));
      toast.success(
        setup === "box_piece" ? `${p.tileCode}: Box + Piece, 1 box = ${validPpb} pieces.` : `${p.tileCode}: counted as ${SETUP_LABEL[setup]}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Unit</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex flex-col gap-4" noValidate>
          {current === "sqft" && (
            <p className="rounded-control bg-warning-soft px-3 py-2 text-sm">This product was counted in Sq. Ft. Choose Piece, Box or Bag.</p>
          )}
          <ChoiceButtons<EntryUnit>
            label="Counted in"
            name="uc-unit"
            value={main}
            onChange={setMain}
            options={[
              { value: "piece", label: "Piece", hint: "Single items" },
              { value: "box", label: "Box", hint: "e.g. tiles" },
              { value: "bag", label: "Bag", hint: "e.g. chemicals" },
            ]}
          />
          {main === "box" && (
            <label className="flex items-start gap-3 rounded-control border border-border p-3 text-base">
              <input type="checkbox" className="mt-1 size-5 accent-primary" checked={withPieces} onChange={(e) => setWithPieces(e.target.checked)} />
              <span>
                Also count pieces
                <span className="block text-sm text-muted">Lets you add, load and show loose pieces as well as boxes (1 box = N pieces).</span>
              </span>
            </label>
          )}
          {main === "box" && (
            <div className="grid gap-4 sm:grid-cols-2">
              {withPieces && (
                <Field id="uc-ppb" label="1 Box = how many Pieces?">
                  <Input id="uc-ppb" className="h-12 text-base" inputMode="numeric" placeholder="e.g. 6" value={ppb} onChange={(e) => setPpb(e.target.value)} />
                </Field>
              )}
              <Field
                id="uc-spb"
                label="Sq. Ft. per box (optional, information)"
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
          )}
          {fromSize && spb.trim() && Number(spb) !== fromSize && (
            <p className="text-sm text-warning">
              Differs from the size ({fmt(fromSize)} sq ft).{" "}
              <button type="button" className="font-medium underline" onClick={() => setSpb(String(fromSize))}>
                Use the size
              </button>
            </p>
          )}
          <p className="rounded-control bg-surface-muted px-3 py-2 font-medium">
            {setup === "box_piece"
              ? `Box + Piece${validPpb ? ` · 1 box = ${validPpb} pieces` : ""}${validPpb && (spb.trim() || fromSize) ? ` = ${fmt(spb.trim() ? Number(spb) : fromSize!)} sq ft` : ""}`
              : setup === "box"
                ? `Box only — stock in whole boxes${spb.trim() ? ` (1 box = ${fmt(Number(spb))} sq ft)` : ""}`
                : setup === "bag"
                  ? "Bag only — stock in bags, no conversion"
                  : "Piece only — stock in pieces, no conversion"}
          </p>
          {changed && storageChanges && hasStock && (
            <p className="text-sm text-warning">
              This changes how the stock is stored. It can only be saved while this product has no stock (good, on display or damaged).
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="self-start" loading={update.isPending} disabled={!changed}>
            Save unit
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
