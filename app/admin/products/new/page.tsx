import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { ProductForm } from "@/frontend/components/products/product-form";

export const metadata: Metadata = { title: "Add product" };

export default function Page() {
  return (
    <RequirePermission permission="products.manage">
      <div className="flex flex-col gap-5">
        <Link href="/admin/products" className="inline-flex w-fit items-center gap-1 text-sm text-muted hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden /> Products
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Add product</h1>
        <ProductForm />
      </div>
    </RequirePermission>
  );
}
