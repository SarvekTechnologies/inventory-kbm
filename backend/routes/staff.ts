import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import { createStaff, deleteStaff, listStaff, resetStaffPassword, updateStaff } from "@/backend/staff/service";
import { isUuid } from "@/shared/catalog";

const anyObject = z.record(z.string(), z.unknown());

function checkId(id: string) {
  if (!isUuid(id)) throw new ApiError(404, "not-found", "Account not found.");
  return id;
}

const noStore = { headers: { "Cache-Control": "no-store" } };

/** GET /api/staff */
export const listStaffRoute = withAuth("staff.manage", async () => NextResponse.json(await listStaff(), noStore));

/** POST /api/staff */
export const createStaffRoute = withAuth("staff.manage", async (request, { user }) => {
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createStaff(body, user), { status: 201, ...noStore });
});

/** PATCH /api/staff/{uid} */
export const updateStaffRoute = withAuth<{ uid: string }>("staff.manage", async (request, { user, params }) => {
  const { uid } = await params;
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await updateStaff(checkId(uid), body, user), noStore);
});

/** DELETE /api/staff/{uid} */
export const deleteStaffRoute = withAuth<{ uid: string }>("staff.manage", async (_request, { user, params }) => {
  const { uid } = await params;
  return NextResponse.json(await deleteStaff(checkId(uid), user), noStore);
});

/** POST /api/staff/{uid}/password */
export const resetPasswordRoute = withAuth<{ uid: string }>("staff.manage", async (request, { user, params }) => {
  const { uid } = await params;
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await resetStaffPassword(checkId(uid), body, user), noStore);
});
