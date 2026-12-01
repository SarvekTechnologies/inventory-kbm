"use client";

import { Dialog } from "@/frontend/components/ui/dialog";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { StockPanel } from "@/frontend/components/products/stock-panel";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { useProduct } from "@/frontend/queries/products";
import { describeUnitConfig } from "@/shared/units";

/** Read-only product details with stock per godown and batch (staff + admin). */
export function ProductStockDialog({ productId, onClose }: { productId: string | null; onClose: () => void }) {
  const product = useProduct(productId ?? "");
  const p = productId ? product.data : null;

  return (
    <Dialog
      open={productId !== null}
      onClose={onClose}
      title={p ? p.name : "Product"}
      description={p ? `${p.tileCode} · ${p.companyName} · ${p.categoryName} · ${p.sizeLabel}` : undefined}
      className="sm:max-w-xl"
    >
      {!productId ? null : product.isPending ? (
        <Skeleton className="h-48" />
      ) : !p ? (
        <p className="text-sm text-muted">This product is no longer available.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <ProductThumb src={p.primaryThumbUrl} alt="" className="size-20" />
            <p className="text-sm text-muted">{describeUnitConfig(p.units)}</p>
          </div>
          <StockPanel product={p} readOnly />
        </div>
      )}
    </Dialog>
  );
}
