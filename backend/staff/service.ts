import "server-only";
import { randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminAuth, adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import type { SessionUser } from "@/shared/roles";
import { generatePassword, passwordResetInput, staffCreateInput, staffUpdateSchema } from "@/shared/staff";

/**
 * Staff accounts. Firebase Auth holds credentials + the `role` claim;
 * users/{uid} holds the profile and the `active` switch that Security Rules
 * and the server session check read on every request.
 */

const newPassword = () => generatePassword((n) => new Uint8Array(randomBytes(n)));

function invalid(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
  const i = error.issues[0];
  return new ApiError(400, "validation-error", i ? (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message) : "Invalid input.");
}

export async function createStaff(
  raw: unknown,
  actor: SessionUser,
): Promise<{ uid: string; generatedPassword: string | null }> {
  const parsed = staffCreateInput.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const input = parsed.data;
  const password = input.password || newPassword();
  const auth = adminAuth();

  let uid: string;
  try {
    const user = await auth.createUser({
      email: input.email,
      password,
      displayName: input.displayName,
      emailVerified: true,
    });
    uid = user.uid;
  } catch (error) {
    if ((error as { code?: string }).code === "auth/email-already-exists") {
      throw new ApiError(409, "duplicate", "An account with this email already exists.");
    }
    throw error;
  }

  try {
    await auth.setCustomUserClaims(uid, { role: input.role });
    const db = adminDb();
    await db.runTransaction(async (tx) => {
      tx.create(db.collection("users").doc(uid), {
        uid,
        email: input.email,
        displayName: input.displayName,
        phone: input.phone,
        role: input.role,
        active: true,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: actor.uid,
      });
      await writeAuditLog(
        { action: "staff.create", actorId: actor.uid, actorName: actor.displayName, targetType: "users", targetId: uid, meta: { role: input.role, email: input.email } },
        tx,
      );
    });
  } catch (error) {
    // Compensate: never leave a login without a profile.
    await auth.deleteUser(uid).catch(() => undefined);
    throw error;
  }

  return { uid, generatedPassword: input.password ? null : password };
}

export async function updateStaff(uid: string, raw: unknown, actor: SessionUser): Promise<{ uid: string; changed: string[] }> {
  const parsed = staffUpdateSchema.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const patch = parsed.data;

  if (uid === actor.uid && (patch.active === false || (patch.role && patch.role !== actor.role))) {
    throw new ApiError(409, "self-lockout", "You can't deactivate your own account or change your own role.");
  }

  const db = adminDb();
  const ref = db.collection("users").doc(uid);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ApiError(404, "not-found", "This account no longer exists.");
    const cur = snap.data()!;
    const changes: Record<string, { from: string | boolean; to: string | boolean }> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== cur[k]) changes[k] = { from: cur[k] ?? "", to: v };
    if (Object.keys(changes).length === 0) return { uid, changed: [] as string[] };

    // Never remove the last active administrator.
    const losesAdmin = cur.role === "admin" && cur.active === true && (patch.role === "staff" || patch.active === false);
    if (losesAdmin) {
      const admins = await tx.get(db.collection("users").where("role", "==", "admin").where("active", "==", true).limit(2));
      if (admins.size <= 1) throw new ApiError(409, "last-admin", "At least one active administrator is required.");
    }

    tx.update(ref, {
      ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to])),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    });
    const action =
      "active" in changes ? (changes.active!.to ? "staff.reactivate" : "staff.deactivate") : "role" in changes ? "staff.role" : "staff.update";
    await writeAuditLog({ action, actorId: actor.uid, actorName: actor.displayName, targetType: "users", targetId: uid, changes }, tx);
    return { uid, changed: Object.keys(changes) };
  });

  // Firestore (checked on every request) is already updated; now Auth.
  const auth = adminAuth();
  if (result.changed.includes("role")) await auth.setCustomUserClaims(uid, { role: patch.role });
  if (result.changed.includes("displayName")) await auth.updateUser(uid, { displayName: patch.displayName });
  if (result.changed.includes("active")) await auth.updateUser(uid, { disabled: patch.active === false });
  if (result.changed.includes("role") || patch.active === false) await auth.revokeRefreshTokens(uid);
  return result;
}

export async function resetStaffPassword(
  uid: string,
  raw: unknown,
  actor: SessionUser,
): Promise<{ generatedPassword: string | null }> {
  const parsed = passwordResetInput.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const snap = await adminDb().collection("users").doc(uid).get();
  if (!snap.exists) throw new ApiError(404, "not-found", "This account no longer exists.");
  const password = parsed.data.password || newPassword();
  await adminAuth().updateUser(uid, { password });
  await adminAuth().revokeRefreshTokens(uid);
  await writeAuditLog({ action: "staff.password-reset", actorId: actor.uid, actorName: actor.displayName, targetType: "users", targetId: uid });
  return { generatedPassword: parsed.data.password ? null : password };
}
