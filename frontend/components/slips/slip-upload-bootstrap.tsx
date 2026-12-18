"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useToast } from "@/frontend/components/ui/toast";
import { slipUploadManager } from "@/frontend/lib/slip-upload-manager";
import { slipKeys } from "@/frontend/queries/slips";

/**
 * Connects the singleton SlipUploadManager (which runs outside React component
 * lifecycles) to the current authenticated staff/admin user, TanStack Query
 * cache invalidation, and toast notifications.
 */
export function SlipUploadBootstrap({
  uid,
  displayName,
  area,
}: {
  uid: string;
  displayName: string;
  area: "admin" | "staff";
}) {
  const qc = useQueryClient();
  const toast = useToast();

  useEffect(() => {
    slipUploadManager.setCallbacks({
      onSlipCompleted: (res) => {
        void qc.invalidateQueries({ queryKey: slipKeys.all });
        void qc.invalidateQueries({ queryKey: slipKeys.detail(res.id) });
        void qc.invalidateQueries({ queryKey: ["dashboard"] });
      },
      onNotify: (tone, message) => {
        toast[tone](message);
      },
    });
  }, [qc, toast]);

  useEffect(() => {
    void slipUploadManager.initialize({ staffId: uid, staffName: displayName, area });
  }, [uid, displayName, area]);

  return null;
}
