import type { Metadata } from "next";
import { DamagedStockPage } from "@/frontend/components/damage/damaged-stock-page";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Damaged stock" };

export default function Page() {
  return (
    <RequirePermission permission="damage.manage">
      <div className="flex flex-col gap-4">
        <header>
          <h1 className="text-2xl font-semibold">Damaged stock</h1>
          <p className="text-muted">Damaged stock in each godown, kept apart from good stock. Mark it repaired or write it off.</p>
        </header>
        <DamagedStockPage />
      </div>
    </RequirePermission>
  );
}
