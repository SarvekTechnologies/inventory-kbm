import "server-only";
import type { ServerSupabase } from "@/backend/supabase/server";
import { BUCKETS } from "@/shared/supabase-config";

/** Slips, uploaded files, audit logs, and extra history details are kept this many days. */
export const SLIP_KEEP_DAYS = 5;

export interface CleanupResult {
  ran: boolean;
  filesRemoved: number;
  deletedSlips: number;
  keptSlipsFilesRemoved: number;
  auditDeleted: number;
  extraDeleted: number;
}

/**
 * Daily cleanup of old loading slips, audit logs, and extra history data (5 days),
 * run as the signed-in admin (RLS and the database functions check the role again):
 *  1. Slip cleanup: deletes closed slips >5d and strips attachment files from finalized/reversed slips >5d.
 *  2. Extra data cleanup: removes closed damage-report photos from storage, then deletes
 *     audit_logs, display_movements, damage_resolutions, and closed damage_reports >5d.
 */
export async function cleanupOldSlips(supabase: ServerSupabase): Promise<CleanupResult> {
  let ran = false;
  let filesRemoved = 0;
  let deletedSlips = 0;
  let keptSlipsFilesRemoved = 0;

  const { data: candidates, error } = await supabase.rpc("begin_slip_cleanup", { p_days: SLIP_KEEP_DAYS });
  if (error) throw error;

  if (candidates?.length) {
    ran = true;
    const filesOf = (c: (typeof candidates)[number]) =>
      [c.attachment_path, ...(c.extra_paths ?? [])].filter((p): p is string => Boolean(p));
    const paths = candidates.flatMap(filesOf);
    const done = new Set(candidates.filter((c) => filesOf(c).length === 0).map((c) => c.slip_id));
    const removedPaths = new Set<string>();
    for (let i = 0; i < paths.length; i += 100) {
      const part = paths.slice(i, i + 100);
      const { data: removed, error: removeError } = await supabase.storage.from(BUCKETS.slipUploads).remove(part);
      if (removeError) {
        console.error("[slips.cleanup] storage remove failed", removeError.message);
        continue;
      }
      filesRemoved += removed?.length ?? 0;
      for (const p of part) removedPaths.add(p);
    }
    for (const c of candidates) {
      const files = filesOf(c);
      if (files.length && files.every((p) => removedPaths.has(p))) done.add(c.slip_id);
    }

    if (done.size) {
      const { data: summary, error: finishError } = await supabase.rpc("finish_slip_cleanup", {
        p_slip_ids: [...done],
        p_days: SLIP_KEEP_DAYS,
      });
      if (finishError) throw finishError;
      const s = (summary ?? {}) as { deleted_slips?: number; kept_slips_files_removed?: number };
      deletedSlips = s.deleted_slips ?? 0;
      keptSlipsFilesRemoved = s.kept_slips_files_removed ?? 0;
    }
  }

  let auditDeleted = 0;
  let extraDeleted = 0;
  const { data: extraRows, error: extraErr } = await supabase.rpc("begin_extra_data_cleanup", { p_days: SLIP_KEEP_DAYS });
  if (extraErr) throw extraErr;

  if (extraRows?.length) {
    ran = true;
    const damageRows = extraRows.filter((r) => r.kind === "damage_photo" && r.photo_paths?.length);
    const damagePaths = damageRows.flatMap((r) => r.photo_paths);
    const removedDamagePaths = new Set<string>();
    for (let i = 0; i < damagePaths.length; i += 100) {
      const part = damagePaths.slice(i, i + 100);
      const { data: removed, error: removeError } = await supabase.storage.from(BUCKETS.slipUploads).remove(part);
      if (removeError) {
        console.error("[extra.cleanup] storage remove failed", removeError.message);
        continue;
      }
      filesRemoved += removed?.length ?? 0;
      for (const p of part) removedDamagePaths.add(p);
    }
    const cleanedDamageIds = damageRows
      .filter((r) => r.photo_paths.every((p) => removedDamagePaths.has(p)))
      .map((r) => r.record_id);

    const { data: extraSummary, error: finishExtraErr } = await supabase.rpc("finish_extra_data_cleanup", {
      p_cleaned_damage_ids: cleanedDamageIds,
      p_days: SLIP_KEEP_DAYS,
    });
    if (finishExtraErr) throw finishExtraErr;
    const es = (extraSummary ?? {}) as {
      audit_deleted?: number;
      display_movements_deleted?: number;
      damage_resolutions_deleted?: number;
      damage_reports_deleted?: number;
    };
    auditDeleted = es.audit_deleted ?? 0;
    extraDeleted =
      (es.display_movements_deleted ?? 0) +
      (es.damage_resolutions_deleted ?? 0) +
      (es.damage_reports_deleted ?? 0);
  }

  return { ran, filesRemoved, deletedSlips, keptSlipsFilesRemoved, auditDeleted, extraDeleted };
}
