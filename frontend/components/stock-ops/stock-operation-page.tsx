"use client";

import { ArrowLeftRight, Eye, PackagePlus, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { ProductFinder } from "@/frontend/components/products/product-finder";
import { ACTION_LABEL, showQty, StockActionForm, type StockAction } from "@/frontend/components/products/stock-actions";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useProduct, useProductStock, type ProductRow } from "@/frontend/queries/inventory";

const ICON = { receive: PackagePlus, adjust: SlidersHorizontal, transfer: ArrowLeftRight, display: Eye } as const;
const INTRO: Record<StockAction, string> = {
  receive: "Add new stock that arrived at a godown.",
  adjust: "Set the real count after checking a godown. The difference is saved with your reason.",
  transfer: "Move stock from one godown to another.",
  display: "Set how many pieces of a godown's stock are kept on display. They stay counted, but can't be moved or put on a slip.",
};

/** Admin: find a tile, then receive / correct / move its stock. */
export function StockOperationPage({ action }: { action: StockAction }) {
  const [picked, setPicked] = useState<ProductRow | null>(null);
  const Icon = ICON[action];
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Icon className="size-6 text-primary" aria-hidden /> {ACTION_LABEL[action]}
        </h1>
        <p className="text-muted">{INTRO[action]}</p>
      </header>
      {picked ? (
        <Picked key={picked.id} id={picked.id} action={action} onChange={() => setPicked(null)} />
      ) : (
        <Card className="p-4">
          <h2 className="mb-3 text-lg font-semibold">1. Find the tile</h2>
          <ProductFinder onPick={setPicked} autoFocus />
        </Card>
      )}
    </div>
  );
}

function Picked({ id, action, onChange }: { id: string; action: StockAction; onChange: () => void }) {
  // Re-read so totals are current after each save.
  const product = useProduct(id);
  const stock = useProductStock(id);
  if (product.isPending || !product.data) return <Skeleton className="h-64" />;
  const p = product.data;
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-lg font-semibold">{p.tileCode}</p>
          <p className="text-sm text-muted">
            {p.companyName} · {p.sizeLabel} · total {showQty(p.totalQty, p)}
          </p>
        </div>
        <Button variant="outline" onClick={onChange}>
          <X className="size-4" aria-hidden /> Choose another tile
        </Button>
      </div>
      <h2 className="text-lg font-semibold">2. Enter the details</h2>
      <StockActionForm product={p} stock={stock.data ?? []} action={action} />
    </Card>
  );
}
