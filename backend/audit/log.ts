import "server-only";
import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { adminDb } from "@/backend/firebase/admin";

type Scalar = string | number | boolean | null;

export interface AuditEntry {
  action: string;
  actorId: string | null;
  actorName?: string | null;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, Scalar>;
  /** Field-level diff for updates: { field: { from, to } }. */
  changes?: Record<string, { from: Scalar; to: Scalar }>;
}

function toDoc(entry: AuditEntry) {
  return {
    action: entry.action,
    actorId: entry.actorId,
    actorName: entry.actorName ?? null,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    meta: entry.meta ?? {},
    changes: entry.changes ?? null,
    at: FieldValue.serverTimestamp(),
  };
}

/** Append-only audit record. Pass a transaction to write atomically with the change. */
export async function writeAuditLog(entry: AuditEntry, tx?: Transaction): Promise<void> {
  const ref = adminDb().collection("auditLogs").doc();
  if (tx) {
    tx.create(ref, toDoc(entry));
  } else {
    await ref.create(toDoc(entry));
  }
}
