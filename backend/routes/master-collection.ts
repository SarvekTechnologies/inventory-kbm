import { NextResponse } from "next/server";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import { isMasterType } from "@/shared/master-data";
import { createMasterRecord } from "@/backend/master-data/service";
import { z } from "zod";

/** Create a company / category / size / godown. Admin only. */
export const POST = withAuth<{ type: string }>("masterData.manage", async (request, { user, params }) => {
  const { type } = await params;
  if (!isMasterType(type)) throw new ApiError(404, "not-found", "Unknown record type.");
  const body = await parseJson(request, z.record(z.string(), z.unknown()));
  const result = await createMasterRecord(type, body, user);
  return NextResponse.json(result, { status: 201 });
});
