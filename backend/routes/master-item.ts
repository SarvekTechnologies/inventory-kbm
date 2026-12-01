import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import { isMasterType } from "@/shared/master-data";
import { updateMasterRecord } from "@/backend/master-data/service";

const ID = /^[A-Za-z0-9]{1,64}$/;

/** Edit fields and/or activate/deactivate a record. Admin only. */
export const PATCH = withAuth<{ type: string; id: string }>(
  "masterData.manage",
  async (request, { user, params }) => {
    const { type, id } = await params;
    if (!isMasterType(type) || !ID.test(id)) throw new ApiError(404, "not-found", "Record not found.");
    const body = await parseJson(request, z.record(z.string(), z.unknown()));
    return NextResponse.json(await updateMasterRecord(type, id, body, user));
  },
);
