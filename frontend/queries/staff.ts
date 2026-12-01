"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { collection, doc, getDoc, getDocs, limit, query, type Timestamp } from "firebase/firestore";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import type { StaffCreateInput, StaffMember } from "@/shared/staff";

const millis = (v: unknown) => (v && typeof (v as Timestamp).toMillis === "function" ? (v as Timestamp).toMillis() : null);

export const staffKeys = { list: ["staff"] as const, me: (uid: string) => ["staff", "me", uid] as const };

function toStaff(id: string, d: Record<string, unknown>): StaffMember {
  return {
    uid: id,
    email: String(d.email ?? ""),
    displayName: String(d.displayName ?? ""),
    phone: String(d.phone ?? ""),
    role: d.role === "admin" ? "admin" : "staff",
    active: d.active === true,
    createdAt: millis(d.createdAt),
    lastLoginAt: millis(d.lastLoginAt),
  };
}

/** All accounts (admin only by rules). A business has tens of staff. */
export function useStaffList() {
  return useQuery({
    queryKey: staffKeys.list,
    queryFn: async () => {
      const fb = getClientFirebase();
      await fb.auth.authStateReady();
      const snap = await getDocs(query(collection(fb.db, "users"), limit(1000)));
      return snap.docs
        .map((d) => toStaff(d.id, d.data()))
        .sort((a, b) => Number(b.active) - Number(a.active) || a.displayName.localeCompare(b.displayName));
    },
  });
}

/** The signed-in user's own profile (rules allow reading your own doc). */
export function useMyProfile(uid: string) {
  return useQuery({
    queryKey: staffKeys.me(uid),
    queryFn: async () => {
      const fb = getClientFirebase();
      await fb.auth.authStateReady();
      const snap = await getDoc(doc(fb.db, "users", uid));
      return snap.exists() ? toStaff(snap.id, snap.data()) : null;
    },
  });
}

export function useCreateStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StaffCreateInput) =>
      apiFetch<{ uid: string; generatedPassword: string | null }>("/api/staff", { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.list }),
  });
}

export function useUpdateStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ uid, patch }: { uid: string; patch: Partial<Omit<StaffMember, "uid">> }) =>
      apiFetch(`/api/staff/${uid}`, { method: "PATCH", body: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.list }),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: ({ uid, password }: { uid: string; password: string }) =>
      apiFetch<{ generatedPassword: string | null }>(`/api/staff/${uid}/password`, { body: { password } }),
  });
}
