import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { buildExport, EXPORT_KINDS, type ExportKind } from "@/backend/exports/service";
import { ApiError, parseJson, toErrorResponse, withAuth } from "@/backend/http/guard";
import { processImportChunk, startImport, validateImportRows } from "@/backend/imports/service";

const anyObject = z.record(z.string(), z.unknown());
const ID = /^[A-Za-z0-9]{1,64}$/;

/** POST /api/imports/validate — dry run, writes nothing. */
export const validateImportRoute = withAuth("excel.import", async (request) =>
  NextResponse.json({ results: await validateImportRows(await parseJson(request, anyObject)) }),
);

/** POST /api/imports — start an import job. */
export const startImportRoute = withAuth("excel.import", async (request, { user }) =>
  NextResponse.json(await startImport(await parseJson(request, anyObject), user), { status: 201 }),
);

/** POST /api/imports/{id}/rows — process one chunk. */
export const importChunkRoute = withAuth<{ id: string }>("excel.import", async (request, { user, params }) => {
  const { id } = await params;
  if (!ID.test(id)) throw new ApiError(404, "not-found", "Import not found.");
  return NextResponse.json({ results: await processImportChunk(id, await parseJson(request, anyObject), user) });
});

const exportRoute = withAuth<{ kind: string }>("excel.export", async (request, { user, params }) => {
  const { kind } = await params;
  const { buffer, fileName } = await buildExport(kind as ExportKind, request.nextUrl.searchParams, user);
  return new Response(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
});

const templateRoute = withAuth<{ kind: string }>("excel.import", async (request, { user }) => {
  const { buffer, fileName } = await buildExport("template", request.nextUrl.searchParams, user);
  return new Response(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
});

/** GET /api/exports/{kind} */
export async function exportsRoute(request: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  if (!(EXPORT_KINDS as readonly string[]).includes(kind)) return toErrorResponse(new ApiError(404, "not-found", "Unknown export."));
  return kind === "template" ? templateRoute(request, ctx) : exportRoute(request, ctx);
}
