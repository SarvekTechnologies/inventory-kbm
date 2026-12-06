import { NextResponse } from "next/server";
import { cleanupOldSlips } from "@/backend/slips/cleanup";
import { ApiError, withAuth } from "@/backend/http/guard";

/** POST /api/slips/cleanup — admin; runs at most once a day (the database keeps the date). */
export const cleanupSlipsRoute = withAuth("slips.finalize", async (_request, { supabase }) => {
  try {
    return NextResponse.json(await cleanupOldSlips(supabase), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[slips.cleanup] failed", error);
    throw new ApiError(500, "cleanup-failed", "Old slips could not be cleaned up. It will be tried again later.");
  }
});
