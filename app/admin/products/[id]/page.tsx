import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { ProductEditor } from "@/frontend/components/products/product-editor";

export const metadata: Metadata = { title: "Product" };

export default function Page({ params }: PageProps<"/admin/products/[id]">) {
  return (
    <RequirePermission permission="products.manage">
      <Editor params={params} />
    </RequirePermission>
  );
}

async function Editor({ params }: { params: PageProps<"/admin/products/[id]">["params"] }) {
  const { id } = await params;
  return <ProductEditor id={id} />;
}
