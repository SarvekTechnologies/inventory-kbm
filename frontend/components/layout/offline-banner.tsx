"use client";

import { CloudOff } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { useLastSynced } from "@/frontend/lib/sync-status";

/** App-wide offline indicator: read-only, showing saved data and its age. */
export function OfflineBanner() {
  const online = useOnlineStatus();
  const lastSynced = useLastSynced();
  return (
    <AnimatePresence initial={false}>
      {!online && (
        <motion.div
          role="status"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden border-b border-warning/40 bg-warning-soft text-warning"
        >
          <p className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-2 text-sm sm:px-6">
            <CloudOff className="size-4 shrink-0" aria-hidden />
            <span>
              <strong>Offline — read-only.</strong> Showing saved data
              {lastSynced ? `, last synced ${new Date(lastSynced).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : ""}.
              Stock may have changed. Saving, submitting and finalizing are disabled until you reconnect.
            </span>
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
