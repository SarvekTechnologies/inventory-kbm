import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { ProductList } from "@/frontend/components/products/product-list";

export const metadata: Metadata = { title: "Products" };

export default function Page() {
  return (
    <RequirePermission permission="products.manage">
      <ProductList />
    </RequirePermission>
  );
}
