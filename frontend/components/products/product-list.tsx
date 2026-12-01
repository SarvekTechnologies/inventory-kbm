"use client";

import { AlertTriangle, Package, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { ExportButton } from "@/frontend/components/excel/export-button";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useProductList } from "@/frontend/queries/products";
import { describeUnitConfig, UNIT_LABEL } from "@/shared/units";
import { ProductThumb } from "./product-thumb";

/** Admin product catalogue (newest changes first). Search & filters: Phase 7. */
export function ProductList() {
  const list = useProductList();
  const products = list.data?.pages.flatMap((p) => p.items) ?? [];
  // console.log("ProductList render", { products, list });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
            <Package className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Products</h1>
            <p className="text-sm text-muted">
              Product catalogue, units and photos. Most recently changed first.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <ExportButton kind="catalogue">Export</ExportButton>
          <Link
            href="/admin/products/new"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-control bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Plus className="size-4" aria-hidden /> Add product
          </Link>
        </div>
      </div>

      {list.isPending ? (
        <Card
          className="divide-y divide-border"
          aria-busy="true"
          aria-label="Loading"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3">
              <Skeleton className="size-14" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </Card>
      ) : list.isError ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <AlertTriangle className="size-6 text-danger" aria-hidden />
          <p className="text-sm">Could not load products.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => list.refetch()}
            loading={list.isRefetching}
          >
            <RefreshCw className="size-4" aria-hidden /> Retry
          </Button>
        </Card>
      ) : products.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted">
          No products yet. Add the first one.
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-border">
              {products.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/admin/products/${p.id}`}
                    className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  >
                    <ProductThumb src={p.primaryThumbUrl} alt="" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="font-mono text-xs text-muted">
                          {p.tileCode}
                        </span>
                        {p.status === "inactive" && <Badge>Inactive</Badge>}
                      </div>
                      <p className="truncate text-xs text-muted">
                        {p.companyName} · {p.categoryName} · {p.sizeLabel}
                      </p>
                      <p className="truncate text-xs text-muted">
                        Stock in {UNIT_LABEL[p.units.primary].many} ·{" "}
                        {describeUnitConfig(p.units)}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          {list.hasNextPage ? (
            <Button
              variant="outline"
              className="self-center"
              onClick={() => list.fetchNextPage()}
              loading={list.isFetchingNextPage}
            >
              Load more
            </Button>
          ) : (
            <p className="text-center text-xs text-muted">
              All {products.length} products shown.
            </p>
          )}
        </>
      )}
    </div>
  );
}
