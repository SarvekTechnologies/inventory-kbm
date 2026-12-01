import { TriangleAlert } from "lucide-react";
import { memo } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import type { InventoryItem } from "@/frontend/queries/inventory";
import { describeEquivalents, formatQuantity } from "@/shared/conversion";

interface Props {
  item: InventoryItem;
  godownNames: Map<string, string>;
  onOpen: (productId: string) => void;
}

/** One inventory row. Memoised; no animation (long lists must scroll smoothly). */
export const InventoryRow = memo(function InventoryRow({ item, godownNames, onOpen }: Props) {
  if (item.kind === "balance") {
    const b = item.balance;
    return (
      <button
        type="button"
        onClick={() => onOpen(b.productId)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <ProductThumb src={b.primaryThumbUrl} alt="" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{b.productName}</p>
          <p className="truncate text-xs text-muted">
            <span className="font-mono">{b.tileCode}</span> · {b.companyName} · {b.sizeLabel} · {b.categoryName}
          </p>
          <p className="truncate text-xs text-muted">
            {b.godownName} · {b.batchCode ? `Batch ${b.batchCode}` : "No batch"}
          </p>
        </div>
        <span className="tabular shrink-0 text-right text-sm font-semibold">{formatQuantity(b.qtyMilli, b.primaryUnit)}</span>
      </button>
    );
  }

  const p = item.product;
  const godowns = Object.entries(p.stockByGodown ?? {})
    .filter(([, qty]) => qty > 0)
    .map(([id, qty]) => ({ name: godownNames.get(id) ?? "Godown", qty }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <button
      type="button"
      onClick={() => onOpen(p.id)}
      className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      <ProductThumb src={p.primaryThumbUrl ? p.primaryThumbUrl : null} alt="" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate font-medium">{p.name}</p>
          {p.lowStock && (
            <Badge tone="warning">
              <TriangleAlert className="size-3" aria-hidden /> Low
            </Badge>
          )}
          {p.status === "inactive" && <Badge>Inactive</Badge>}
        </div>
        <p className="truncate text-xs text-muted">
          <span className="font-mono">{p.tileCode}</span> · {p.companyName} · {p.sizeLabel} · {p.categoryName}
        </p>
        {godowns.length > 0 ? (
          <p className="mt-1 flex flex-wrap gap-1">
            {godowns.map((g) => (
              <span key={g.name} className="tabular rounded-full bg-surface-muted px-2 py-0.5 text-xs">
                {g.name}: {formatQuantity(g.qty, p.units.primary)}
              </span>
            ))}
          </p>
        ) : (
          <p className="mt-1 text-xs text-danger">Out of stock</p>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p className="tabular text-sm font-semibold">{formatQuantity(p.totalStockMilli ?? 0, p.units.primary)}</p>
        {(p.totalStockMilli ?? 0) > 0 && p.units.alternatives.length > 0 && (
          <p className="tabular hidden text-xs text-muted sm:block">
            {describeEquivalents(p.totalStockMilli, p.units).split(" = ").slice(1).join(" · ")}
          </p>
        )}
      </div>
    </button>
  );
});
