"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  type Timestamp,
} from "firebase/firestore";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import type {
  MasterRecord,
  MasterType,
  RecordStatus,
} from "@/shared/master-data";

/**
 * Master-data lists are small (tens to a few hundred rows), so each is read
 * in one bounded query and cached. Reads go straight to Firestore under
 * Security Rules; writes go through the API.
 */
const MAX_ROWS = 1000;

const SORT_FIELD: Record<MasterType, string> = {
  companies: "nameNorm",
  categories: "nameNorm",
  sizes: "labelNorm",
  godowns: "nameNorm",
};

export const masterKeys = {
  all: ["master"] as const,
  list: (type: MasterType) => ["master", type] as const,
};

function millis(value: unknown): number | null {
  return value && typeof (value as Timestamp).toMillis === "function"
    ? (value as Timestamp).toMillis()
    : null;
}

async function fetchMasterList<T extends MasterType>(
  type: T,
): Promise<MasterRecord<T>[]> {
  const { auth, db } = getClientFirebase();
  await auth.authStateReady(); // rules need the signed-in user's token
  const snap = await getDocs(
    query(collection(db, type), orderBy(SORT_FIELD[type]), limit(MAX_ROWS)),
  );
  const rows = snap.docs.map((d) => {
    const data = d.data();
    return {
      ...data,
      id: d.id,
      status: (data.status as RecordStatus) ?? "active",
      createdAt: millis(data.createdAt),
      updatedAt: millis(data.updatedAt),
    } as unknown as MasterRecord<T>;
  });
  if (type === "sizes") {
    (rows as MasterRecord<"sizes">[]).sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.label.localeCompare(b.label, undefined, { numeric: true }),
    );
  }
  return rows;
}

export function useMasterList<T extends MasterType>(type: T) {
  return useQuery({
    queryKey: masterKeys.list(type),
    queryFn: () => fetchMasterList(type),
  });
}

export function useCreateMaster(type: MasterType) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<{ id: string }>(`/api/master/${type}`, {
        method: "POST",
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: masterKeys.list(type) }),
  });
}

export function useUpdateMaster(type: MasterType) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Record<string, unknown>;
    }) =>
      apiFetch<{ id: string; changed: string[] }>(`/api/master/${type}/${id}`, {
        method: "PATCH",
        body: patch,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: masterKeys.list(type) }),
  });
}
