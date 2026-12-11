"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/frontend/lib/api-client";
import type { StaffCreateInput, StaffMember, StaffUpdateInput } from "@/shared/staff";

/**
 * Staff accounts are managed through server routes because creating
 * logins and changing roles needs the service-role key (never in the browser).
 */
export const staffKeys = { list: ["staff"] as const };

export function useStaffList() {
  return useQuery({ queryKey: staffKeys.list, queryFn: () => apiFetch<StaffMember[]>("/api/staff") });
}

export function useCreateStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StaffCreateInput) => apiFetch<{ id: string; generatedPassword: string | null }>("/api/staff", { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.list }),
  });
}

export function useUpdateStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: StaffUpdateInput }) => apiFetch(`/api/staff/${id}`, { method: "PATCH", body: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.list }),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      apiFetch<{ generatedPassword: string | null }>(`/api/staff/${id}/password`, { body: { password } }),
  });
}

export function useDeleteStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ ok: true }>(`/api/staff/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: staffKeys.list }),
  });
}
