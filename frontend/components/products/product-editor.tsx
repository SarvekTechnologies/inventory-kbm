"use client";

import { ArrowLeft, Power, PowerOff } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { MovementList } from "@/frontend/components/ledger/movement-list";
import { useProductMovements } from "@/frontend/queries/ledger";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { useProduct, useUpdateProduct } from "@/frontend/queries/products";
import { BatchesPanel } from "./batches-panel";
// Cloud Storage disabled (Spark plan): photo manager commented out.
// import { ImageManager } from "./image-manager";
import { StockPanel } from "./stock-panel";
import { ProductForm } from "./product-form";
import { ProductThumb } from "./product-thumb";

export function ProductEditor({ id }: { id: string }) {
  const product = useProduct(id);
  const update = useUpdateProduct(id);
  const toast = useToast();
  const online = useOnlineStatus();
  const [confirming, setConfirming] = useState(false);

  if (product.isPending) {
    return (
      <div className="flex flex-col gap-5" aria-busy="true">
        <Skeleton className="h-14 w-80" />
        <Skeleton className="h-40" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (product.isError || !product.data) {
    return (
      <Card className="p-8 text-center text-sm">
        {product.isError ? "Could not load this product." : "This product does not exist."}{" "}
        <Link href="/admin/products" className="text-primary underline">
          Back to products
        </Link>
      </Card>
    );
  }

  const p = product.data;

  async function setStatus(status: "active" | "inactive") {
    try {
      await update.mutateAsync({ status });
      toast.success(status === "active" ? "Product reactivated." : "Product deactivated.");
      setConfirming(false);
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not change the status.");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Link href="/admin/products" className="inline-flex w-fit items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Products
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <ProductThumb src={p.primaryThumbUrl} alt="" />
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{p.name}</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span className="font-mono">{p.tileCode}</span> · {p.companyName}
              {p.status === "inactive" && <Badge>Inactive</Badge>}
            </p>
          </div>
        </div>
        {p.status === "active" ? (
          <Button variant="outline" onClick={() => setConfirming(true)} disabled={!online}>
            <PowerOff className="size-4" aria-hidden /> Deactivate
          </Button>
        ) : (
          <Button variant="outline" onClick={() => setStatus("active")} loading={update.isPending} disabled={!online}>
            <Power className="size-4" aria-hidden /> Reactivate
          </Button>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <StockPanel product={p} />
        <BatchesPanel product={p} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Stock history</CardTitle>
        </CardHeader>
        <CardContent>
          <ProductHistory productId={p.id} />
        </CardContent>
      </Card>
      {/* Cloud Storage disabled (Spark plan): <ImageManager product={p} /> */}
      <ProductForm product={p} />

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        dismissible={!update.isPending}
        title="Deactivate product?"
        description={`"${p.name}" will no longer be offered for new loading slips. Its history and stock records stay intact, and you can reactivate it later.`}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={update.isPending}>
              Cancel
            </Button>
            <Button variant="danger" loading={update.isPending} onClick={() => setStatus("inactive")}>
              Deactivate
            </Button>
          </>
        }
      />
    </div>
  );
}

function ProductHistory({ productId }: { productId: string }) {
  const q = useProductMovements(productId);
  return <MovementList q={q} showProduct={false} empty="No stock movements yet." />;
}
