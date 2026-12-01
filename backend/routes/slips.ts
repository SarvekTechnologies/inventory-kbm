import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import {
  cancelSlip,
  createSlip,
  duplicateSlip,
  finalizeSlip,
  rejectSlip,
  reverseSlip,
  submitSlip,
  updateSlip,
} from "@/backend/slips/service";

const ID = /^[A-Za-z0-9]{1,64}$/;
const anyObject = z.record(z.string(), z.unknown());
type IdParams = { id: string };
type ActionParams = { id: string; action: string };

function slipId(id: string) {
  if (!ID.test(id)) throw new ApiError(404, "not-found", "Slip not found.");
  return id;
}

/** POST /api/slips — create a draft (or create + submit). */
export const createSlipRoute = withAuth(
  "slips.create",
  async (request, { user }) => {
    const body = await parseJson(request, anyObject);
    return NextResponse.json(await createSlip(body, user), { status: 201 });
  },
);

/** PATCH /api/slips/{id} — owner edits a draft; admin corrects a submitted slip. */
export const updateSlipRoute = withAuth<IdParams>(
  "slips.create",
  async (request, { user, params }) => {
    const { id } = await params;
    const body = await parseJson(request, anyObject);
    return NextResponse.json(await updateSlip(slipId(id), body, user));
  },
);

/** POST /api/slips/{id}/{action} — each action has its own permission. */
const actions = {
  submit: withAuth<ActionParams>("slips.create", async (_r, { user, params }) =>
    NextResponse.json(await submitSlip(slipId((await params).id), user)),
  ),
  cancel: withAuth<ActionParams>("slips.create", async (_r, { user, params }) =>
    NextResponse.json(await cancelSlip(slipId((await params).id), user)),
  ),
  duplicate: withAuth<ActionParams>(
    "slips.create",
    async (_r, { user, params }) =>
      NextResponse.json(await duplicateSlip(slipId((await params).id), user), {
        status: 201,
      }),
  ),
  reject: withAuth<ActionParams>(
    "slips.reject",
    async (request, { user, params }) =>
      NextResponse.json(
        await rejectSlip(
          slipId((await params).id),
          await parseJson(request, anyObject),
          user,
        ),
      ),
  ),
  finalize: withAuth<ActionParams>(
    "slips.finalize",
    async (_r, { user, params }) =>
      NextResponse.json(await finalizeSlip(slipId((await params).id), user)),
  ),
  reverse: withAuth<ActionParams>(
    "slips.reverse",
    async (request, { user, params }) =>
      NextResponse.json(
        await reverseSlip(
          slipId((await params).id),
          await parseJson(request, anyObject),
          user,
        ),
      ),
  ),
} as const;

export async function slipActionRoute(
  request: NextRequest,
  ctx: { params: Promise<ActionParams> },
) {
  const { action } = await ctx.params;
  const handler = actions[action as keyof typeof actions];
  if (!handler)
    return NextResponse.json(
      { error: { code: "not-found", message: "Unknown action." } },
      { status: 404 },
    );
  return handler(request, ctx);
}
