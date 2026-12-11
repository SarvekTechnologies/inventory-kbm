import "server-only";
import { randomBytes } from "node:crypto";
import { ApiError } from "@/backend/http/guard";
import { supabaseAdmin } from "@/backend/supabase/admin";
import { fromDbError } from "@/backend/supabase/errors";
import { displayLogin, toLoginEmail, type SessionUser } from "@/shared/roles";
import {
  generatePassword,
  passwordResetInput,
  staffCreateInput,
  staffUpdateSchema,
  type StaffMember,
} from "@/shared/staff";

/**
 * Staff accounts. Creating logins, changing roles and passwords need the
 * service-role key, so this runs on the server only, after the route has
 * checked that the caller is an active admin.
 */

const BAN_FOREVER = "876000h"; // ~100 years: blocks sign-in and token refresh

function audit(actor: SessionUser, action: string, entityId: string, changes: Record<string, unknown>) {
  return supabaseAdmin()
    .from("audit_logs")
    .insert({ actor_id: actor.uid, action, entity_type: "profile", entity_id: entityId, changes: changes as never })
    .then(({ error }) => {
      if (error) console.error("[audit] could not record", action, error.message);
    });
}

function validationError(issues: { path: PropertyKey[]; message: string }[]): ApiError {
  const detail = issues
    .slice(0, 5)
    .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
  return new ApiError(400, "validation-error", detail || "Invalid request.");
}

export async function listStaff(): Promise<StaffMember[]> {
  const admin = supabaseAdmin();
  const { data: profiles, error } = await admin
    .from("profiles")
    .select("id, full_name, phone, role, active, created_at")
    .order("full_name")
    .limit(1000);
  if (error) throw fromDbError(error);

  const logins = new Map<string, { email: string; lastSignInAt: string | null }>();
  for (let page = 1; page <= 10; page++) {
    const { data, error: e } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (e) throw new ApiError(500, "server-error", "Could not read login accounts.");
    for (const u of data.users) logins.set(u.id, { email: u.email ?? "", lastSignInAt: u.last_sign_in_at ?? null });
    if (data.users.length < 1000) break;
  }

  return profiles
    .map((p) => ({
      id: p.id,
      login: displayLogin(logins.get(p.id)?.email),
      fullName: p.full_name,
      phone: p.phone ?? "",
      role: p.role,
      active: p.active,
      createdAt: p.created_at,
      lastSignInAt: logins.get(p.id)?.lastSignInAt ?? null,
    }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.fullName.localeCompare(b.fullName));
}

export async function createStaff(body: unknown, actor: SessionUser): Promise<{ id: string; generatedPassword: string | null }> {
  const parsed = staffCreateInput.safeParse(body);
  if (!parsed.success) throw validationError(parsed.error.issues);
  const input = parsed.data;
  const password = input.password || generatePassword((n) => randomBytes(n));
  const admin = supabaseAdmin();

  const { data, error } = await admin.auth.admin.createUser({
    email: toLoginEmail(input.login),
    password,
    email_confirm: true,
    app_metadata: { role: input.role },
    user_metadata: { full_name: input.fullName },
  });
  if (error || !data.user) {
    if (error?.code === "email_exists" || /already/i.test(error?.message ?? "")) {
      throw new ApiError(409, "duplicate", "Someone already uses this username or email.");
    }
    if (error?.code === "weak_password") throw new ApiError(400, "weak-password", "Choose a longer password (at least 6 characters).");
    throw new ApiError(500, "server-error", "Could not create the login. Please try again.");
  }
  const id = data.user.id;
  // The sign-up trigger creates the profile; make sure it matches what was asked.
  const { error: pe } = await admin
    .from("profiles")
    .upsert({ id, full_name: input.fullName, phone: input.phone || null, role: input.role, active: true }, { onConflict: "id" });
  if (pe) {
    await admin.auth.admin.deleteUser(id).catch(() => undefined);
    throw fromDbError(pe);
  }
  await audit(actor, "staff.create", id, { login: input.login, role: input.role });
  return { id, generatedPassword: input.password ? null : password };
}

export async function updateStaff(id: string, body: unknown, actor: SessionUser): Promise<{ ok: true }> {
  const parsed = staffUpdateSchema.safeParse(body);
  if (!parsed.success) throw validationError(parsed.error.issues);
  const patch = parsed.data;
  if (id === actor.uid && (patch.active === false || (patch.role && patch.role !== "admin"))) {
    throw new ApiError(409, "self-lockout", "You can't remove your own admin access or deactivate yourself.");
  }
  const admin = supabaseAdmin();
  const { data: existing, error: le } = await admin.from("profiles").select("id").eq("id", id).maybeSingle();
  if (le) throw fromDbError(le);
  if (!existing) throw new ApiError(404, "not-found", "Account not found.");

  const row: { full_name?: string; phone?: string | null; role?: "admin" | "staff"; active?: boolean } = {};
  if (patch.fullName !== undefined) row.full_name = patch.fullName;
  if (patch.phone !== undefined) row.phone = patch.phone || null;
  if (patch.role !== undefined) row.role = patch.role;
  if (patch.active !== undefined) row.active = patch.active;
  const { error } = await admin.from("profiles").update(row).eq("id", id);
  if (error) throw fromDbError(error);

  if (patch.role !== undefined || patch.active !== undefined || patch.fullName !== undefined) {
    const { error: ae } = await admin.auth.admin.updateUserById(id, {
      ...(patch.role !== undefined ? { app_metadata: { role: patch.role } } : {}),
      ...(patch.fullName !== undefined ? { user_metadata: { full_name: patch.fullName } } : {}),
      ...(patch.active !== undefined ? { ban_duration: patch.active ? "none" : BAN_FOREVER } : {}),
    });
    if (ae) console.error("[staff] could not update login", ae.message);
  }
  await audit(actor, "staff.update", id, patch);
  return { ok: true };
}

export async function resetStaffPassword(id: string, body: unknown, actor: SessionUser): Promise<{ generatedPassword: string | null }> {
  const parsed = passwordResetInput.safeParse(body);
  if (!parsed.success) throw validationError(parsed.error.issues);
  const password = parsed.data.password || generatePassword((n) => randomBytes(n));
  const { error } = await supabaseAdmin().auth.admin.updateUserById(id, { password });
  if (error) {
    if (error.status === 404) throw new ApiError(404, "not-found", "Account not found.");
    throw new ApiError(500, "server-error", "Could not change the password. Please try again.");
  }
  await audit(actor, "staff.password_reset", id, {});
  return { generatedPassword: parsed.data.password ? null : password };
}

export async function deleteStaff(id: string, actor: SessionUser): Promise<{ ok: true }> {
  if (id === actor.uid) {
    throw new ApiError(409, "self-lockout", "You can't delete your own account.");
  }
  const admin = supabaseAdmin();
  const { data: existing, error: le } = await admin.from("profiles").select("id, full_name").eq("id", id).maybeSingle();
  if (le) throw fromDbError(le);
  if (!existing) throw new ApiError(404, "not-found", "Account not found.");

  const { error: authErr } = await admin.auth.admin.deleteUser(id);
  if (authErr && authErr.status !== 404) {
    throw new ApiError(500, "server-error", "Could not delete the login. Please try again.");
  }
  // Ensure profile row is gone even if auth user was already missing.
  const { error: profErr } = await admin.from("profiles").delete().eq("id", id);
  if (profErr) throw fromDbError(profErr);

  await audit(actor, "staff.delete", id, { name: existing.full_name });
  return { ok: true };
}
