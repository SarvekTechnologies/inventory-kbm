"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { Button, type ButtonProps } from "@/frontend/components/ui/button";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { apiDownload } from "@/frontend/lib/download";

/** Downloads /api/exports/{kind}?{params} as an .xlsx file. */
export function ExportButton({
  kind,
  params,
  children,
  ...props
}: { kind: string; params?: URLSearchParams | Record<string, string> } & Omit<ButtonProps, "onClick">) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const online = useOnlineStatus();

  async function run() {
    setBusy(true);
    try {
      const qs = new URLSearchParams(params instanceof URLSearchParams ? params : Object.entries(params ?? {}).filter(([, v]) => v));
      await apiDownload(`/api/exports/${kind}${qs.size ? `?${qs}` : ""}`, `kbm-${kind}.xlsx`);
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={run} loading={busy} disabled={!online} {...props}>
      {!busy && <Download className="size-4" aria-hidden />}
      {children}
    </Button>
  );
}
