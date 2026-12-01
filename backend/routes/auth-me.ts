import { NextResponse } from "next/server";
import { withAuth } from "@/backend/http/guard";
import { PERMISSIONS, can, type Permission } from "@/shared/permissions";

/** Current user and the permissions they hold (for hiding UI controls). */
export const GET = withAuth(null, async (_request, { user }) => {
  const permissions = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(user.role, p));
  return NextResponse.json(
    {
      user: { uid: user.uid, email: user.email, displayName: user.displayName, role: user.role },
      permissions,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
});
