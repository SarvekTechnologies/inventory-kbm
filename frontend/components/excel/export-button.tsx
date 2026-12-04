"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { Button, type ButtonProps } from "@/frontend/components/ui/button";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { exportInventory } from "@/frontend/lib/export-inventory";
import type { ProductFilters } from "@/shared/catalog";

/** Downloads the inventory (optionally filtered) as an Excel file. */
export function ExportButton({ filters, children, ...props }: { filters?: Partial<ProductFilters> } & Omit<ButtonProps, "onClick">) {
  const [progress, setProgress] = useState<number | null>(null);
  const toast = useToast();
  const online = useOnlineStatus();

  async function run() {
    setProgress(0);
    try {
      const n = await exportInventory(filters, setProgress);
      toast.success(`Downloaded ${n} tiles.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <Button variant="outline" size="lg" onClick={run} loading={progress !== null} disabled={!online} {...props}>
      {progress === null && <Download className="size-5" aria-hidden />}
      {progress !== null && progress > 0 ? `${progress} rows…` : children}
    </Button>
  );
}
