import "server-only";
import type { ServerSupabase } from "@/backend/supabase/server";
import { BUCKETS } from "@/shared/supabase-config";

/** Slips (and their uploaded files) are kept this many days. */
export const SLIP_KEEP_DAYS = 5;

export interface CleanupResult {
  ran: boolean;
  filesRemoved: number;
  deletedSlips: number;
  keptSlipsFilesRemoved: number;
}

/**
 * Daily cleanup of old loading slips, run as the signed-in admin (RLS and
 * the database functions check the role again):
 *  1. begin_slip_cleanup: candidates, or nothing if it already ran today;
 *  2. delete their files through the Storage API;
 *  3. finish_slip_cleanup: only for slips whose file is gone — deletes old
 *     closed slips, strips the file from finalized ones. Ledger rows stay.
 */
export async function cleanupOldSlips(supabase: ServerSupabase): Promise<CleanupResult> {
  const { data: candidates, error } = await supabase.rpc("begin_slip_cleanup", { p_days: SLIP_KEEP_DAYS });
  if (error) throw error;
  if (!candidates?.length) return { ran: false, filesRemoved: 0, deletedSlips: 0, keptSlipsFilesRemoved: 0 };

  const filesOf = (c: (typeof candidates)[number]) => [c.attachment_path, ...(c.extra_paths ?? [])].filter((p): p is string => Boolean(p));
  const paths = candidates.flatMap(filesOf);
  const done = new Set(candidates.filter((c) => filesOf(c).length === 0).map((c) => c.slip_id));
  let filesRemoved = 0;
  const removedPaths = new Set<string>();
  for (let i = 0; i < paths.length; i += 100) {
    const part = paths.slice(i, i + 100);
    const { data: removed, error: removeError } = await supabase.storage.from(BUCKETS.slipUploads).remove(part);
    if (removeError) {
      console.error("[slips.cleanup] storage remove failed", removeError.message);
      continue; // these slips keep their file and row; tomorrow's run tries again
    }
    filesRemoved += removed?.length ?? 0;
    for (const p of part) removedPaths.add(p);
  }
  // A slip is finished only when all of its files are gone (a path already missing in Storage counts as gone).
  for (const c of candidates) {
    const files = filesOf(c);
    if (files.length && files.every((p) => removedPaths.has(p))) done.add(c.slip_id);
  }

  if (!done.size) return { ran: true, filesRemoved, deletedSlips: 0, keptSlipsFilesRemoved: 0 };
  const { data: summary, error: finishError } = await supabase.rpc("finish_slip_cleanup", {
    p_slip_ids: [...done],
    p_days: SLIP_KEEP_DAYS,
  });
  if (finishError) throw finishError;
  const s = (summary ?? {}) as { deleted_slips?: number; kept_slips_files_removed?: number };
  return { ran: true, filesRemoved, deletedSlips: s.deleted_slips ?? 0, keptSlipsFilesRemoved: s.kept_slips_files_removed ?? 0 };
}
