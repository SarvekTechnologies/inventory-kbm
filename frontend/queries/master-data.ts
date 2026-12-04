"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertOnline, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import type { MasterRecord, MasterType } from "@/shared/master-data";

/**
 * Master-data lists are small (tens to a few hundred rows), so each is read
 * in one bounded query and cached. Reads and writes go straight to Supabase;
 * Row Level Security lets every active user read and only admins write.
 */
const MAX_ROWS = 1000;

/** Columns read per list — never `select *`. */
const COLUMNS: Record<MasterType, string> = {
  companies: "id, name, active, created_at, updated_at",
  categories: "id, name, active, created_at, updated_at",
  sizes: "id, label, active, created_at, updated_at",
  godowns: "id, name, address, active, created_at, updated_at",
};
const SORT: Record<MasterType, string> = {
  companies: "name_norm",
  categories: "name_norm",
  sizes: "label_norm",
  godowns: "name_norm",
};
const SINGULAR: Record<MasterType, string> = {
  companies: "company",
  categories: "category",
  sizes: "size",
  godowns: "godown",
};

export const masterKeys = {
  all: ["master"] as const,
  list: (type: MasterType) => ["master", type] as const,
};

type Row = Record<string, unknown> & { id: string; active: boolean; created_at: string; updated_at: string };

function toRecord<T extends MasterType>(type: T, row: Row): MasterRecord<T> {
  const base = {
    id: row.id,
    status: row.active ? "active" : "inactive",
    createdAt: Date.parse(row.created_at) || null,
    updatedAt: Date.parse(row.updated_at) || null,
  };
  switch (type) {
    case "sizes":
      return { ...base, label: String(row.label), sortOrder: 0 } as MasterRecord<T>;
    case "godowns":
      return { ...base, name: String(row.name), code: "", address: String(row.address ?? ""), description: "" } as MasterRecord<T>;
    default:
      return { ...base, name: String(row.name) } as MasterRecord<T>;
  }
}

/** Natural order for sizes: 2x2 before 12x18. */
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export async function fetchMasterList<T extends MasterType>(type: T): Promise<MasterRecord<T>[]> {
  const rows = unwrap(
    await getSupabase().from(type).select(COLUMNS[type]).order(SORT[type]).limit(MAX_ROWS),
  ) as unknown as Row[];
  const records = rows.map((r) => toRecord(type, r));
  if (type === "sizes") (records as MasterRecord<"sizes">[]).sort((a, b) => natural(a.label, b.label));
  return records;
}

export function useMasterList<T extends MasterType>(type: T) {
  return useQuery({
    queryKey: masterKeys.list(type),
    queryFn: () => fetchMasterList(type),
    staleTime: 5 * 60_000, // small, rarely-changing lists
  });
}

/** Form values → table columns (only the columns each table has). */
function toColumns(type: MasterType, input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (type === "sizes") {
    if (input.label !== undefined) out.label = String(input.label).trim().replace(/\s*[x×*]\s*/gi, "x");
  } else if (input.name !== undefined) {
    out.name = String(input.name).trim();
  }
  if (type === "godowns" && input.address !== undefined) out.address = String(input.address).trim() || null;
  if (input.status !== undefined) out.active = input.status === "active";
  return out;
}

const duplicateMessage = (type: MasterType) =>
  `A ${SINGULAR[type]} with this ${type === "sizes" ? "size" : "name"} already exists.`;

export function useCreateMaster(type: MasterType) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Record<string, unknown>) => {
      assertOnline();
      const row = unwrap(
        await getSupabase().from(type).insert(toColumns(type, input) as never).select("id").single(),
        duplicateMessage(type),
      ) as { id: string };
      return { id: row.id };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: masterKeys.list(type) }),
  });
}

export function useUpdateMaster(type: MasterType) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) => {
      assertOnline();
      const columns = toColumns(type, patch);
      unwrap(await getSupabase().from(type).update(columns as never).eq("id", id).select("id").single(), duplicateMessage(type));
      return { id, changed: Object.keys(columns) };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: masterKeys.list(type) }),
  });
}
