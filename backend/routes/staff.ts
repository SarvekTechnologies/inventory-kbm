import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import { createStaff, resetStaffPassword, updateStaff } from "@/backend/staff/service";

const UID = /^[A-Za-z0-9_-]{1,128}$/;
const anyObject = z.record(z.string(), z.unknown());

function checkUid(uid: string) {
  if (!UID.test(uid)) throw new ApiError(404, "not-found", "Account not found.");
  return uid;
}

const noStore = { headers: { "Cache-Control": "no-store" } };

/** POST /api/staff */
export const createStaffRoute = withAuth("staff.manage", async (request, { user }) => {
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createStaff(body, user), { status: 201, ...noStore });
});

/** PATCH /api/staff/{uid} */
export const updateStaffRoute = withAuth<{ uid: string }>("staff.manage", async (request, { user, params }) => {
  const { uid } = await params;
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await updateStaff(checkUid(uid), body, user));
});

/** POST /api/staff/{uid}/password */
export const resetPasswordRoute = withAuth<{ uid: string }>("staff.manage", async (request, { user, params }) => {
  const { uid } = await params;
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await resetStaffPassword(checkUid(uid), body, user), noStore);
});
