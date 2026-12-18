import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/backend/http/guard";
import type { ServerSupabase } from "@/backend/supabase/server";
import { completeSlipUpload } from "./uploads";

function mockSupabase(opts: {
  slip: { id: string; slip_no: string; status: string; upload_status: string | null; idempotency_key: string | null; version: number } | null;
  files?: { file_index: number; storage_path: string; original_name: string; upload_size: number }[];
  storageInfo?: Record<string, { size?: number } | null>;
}) {
  const rpcCalls: { fn: string; args: unknown }[] = [];

  const supabase = {
    from: (table: string) => {
      if (table === "loading_slips") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.slip, error: null }),
            }),
          }),
        };
      }
      if (table === "slip_upload_files") {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({ data: opts.files ?? [], error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    storage: {
      from: () => ({
        info: async (path: string) => {
          const hit = opts.storageInfo?.[path];
          if (!hit) return { data: null, error: { message: "Object not found" } };
          return { data: hit, error: null };
        },
      }),
    },
    rpc: vi.fn(async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      if (fn === "mark_slip_upload_stored") return { data: { upload_status: "STORED" }, error: null };
      if (fn === "complete_slip_upload") {
        return {
          data: {
            id: opts.slip?.id,
            slip_no: opts.slip?.slip_no,
            status: "submitted",
            upload_status: "COMPLETED",
            version: (opts.slip?.version ?? 1) + 1,
            already_completed: false,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    }),
  } as unknown as ServerSupabase;

  return { supabase, rpcCalls };
}

describe("backend/slips/uploads completeSlipUpload", () => {
  it("refuses completion when storage object is missing (never updates DB without storage verification)", async () => {
    const { supabase, rpcCalls } = mockSupabase({
      slip: { id: "s1", slip_no: "LS-1", status: "uploading", upload_status: "UPLOADING", idempotency_key: "k1", version: 1 },
      files: [{ file_index: 0, storage_path: "u1/s1/0-a.pdf", original_name: "a.pdf", upload_size: 1200 }],
      storageInfo: {},
    });

    await expect(completeSlipUpload(supabase, "s1", "k1")).rejects.toMatchObject({
      status: 409,
      code: "storage-unverified",
    } satisfies Partial<ApiError>);
    expect(rpcCalls).toHaveLength(0);
  });

  it("refuses completion when stored file size does not match expected upload size", async () => {
    const { supabase, rpcCalls } = mockSupabase({
      slip: { id: "s1", slip_no: "LS-1", status: "uploading", upload_status: "UPLOADING", idempotency_key: "k1", version: 1 },
      files: [{ file_index: 0, storage_path: "u1/s1/0-a.pdf", original_name: "a.pdf", upload_size: 1200 }],
      storageInfo: { "u1/s1/0-a.pdf": { size: 600 } },
    });

    await expect(completeSlipUpload(supabase, "s1", "k1")).rejects.toMatchObject({
      status: 409,
      code: "storage-unverified",
    } satisfies Partial<ApiError>);
    expect(rpcCalls).toHaveLength(0);
  });

  it("transitions STORED -> COMPLETED only after verifying all storage files", async () => {
    const { supabase, rpcCalls } = mockSupabase({
      slip: { id: "s1", slip_no: "LS-1", status: "uploading", upload_status: "UPLOADING", idempotency_key: "k1", version: 1 },
      files: [{ file_index: 0, storage_path: "u1/s1/0-a.pdf", original_name: "a.pdf", upload_size: 1200 }],
      storageInfo: { "u1/s1/0-a.pdf": { size: 1200 } },
    });

    const res = await completeSlipUpload(supabase, "s1", "k1");
    expect(res).toMatchObject({
      id: "s1",
      slip_no: "LS-1",
      status: "submitted",
      upload_status: "COMPLETED",
      already_completed: false,
    });
    expect(rpcCalls.map((c) => c.fn)).toEqual(["mark_slip_upload_stored", "complete_slip_upload"]);
  });

  it("returns idempotently when already COMPLETED without touching storage or RPCs", async () => {
    const { supabase, rpcCalls } = mockSupabase({
      slip: { id: "s1", slip_no: "LS-1", status: "submitted", upload_status: "COMPLETED", idempotency_key: "k1", version: 2 },
    });

    const res = await completeSlipUpload(supabase, "s1", "k1");
    expect(res.already_completed).toBe(true);
    expect(res.status).toBe("submitted");
    expect(rpcCalls).toHaveLength(0);
  });
});
