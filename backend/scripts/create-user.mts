/**
 * Bootstrap / recovery tool: create or update a Supabase login with a role.
 * Use it to create the FIRST administrator. Staff accounts are normally
 * created from the admin panel.
 *
 *   npm run create-user -- --email owner@example.com --name "Owner" --role admin
 *   npm run create-user -- --username admin --name "Admin" --role admin
 *
 * A --username is stored as <username>@kbm.local and signs in as just the
 * username.
 *
 * Password: taken from the USER_PASSWORD env var, otherwise a strong random
 * password is generated and printed once. An existing user's password is
 * only changed with --reset-password.
 *
 * Reads .env.local (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY).
 */
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    username: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "admin" },
    "reset-password": { type: "boolean", default: false },
  },
});

const { supabaseAdmin } = await import("@/backend/supabase/admin");
const { isRole, toLoginEmail } = await import("@/shared/roles");

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const username = values.username?.trim().toLowerCase();
if (username !== undefined && !/^[a-z0-9._-]{3,30}$/.test(username)) fail("--username: 3-30 letters, numbers, . _ or -");
const email = username ? toLoginEmail(username) : values.email?.trim().toLowerCase();
const fullName = values.name?.trim();
const role = values.role;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("--username or --email is required (email must be valid)");
if (!fullName) fail("--name is required");
if (!isRole(role)) fail('--role must be "admin" or "staff"');

const envPassword = process.env.USER_PASSWORD;
if (envPassword !== undefined && envPassword.length < 6) fail("USER_PASSWORD must be at least 6 characters");
const password = envPassword ?? randomBytes(12).toString("base64url");

const admin = supabaseAdmin();

// Find an existing login with this email (paged; small user counts).
async function findUserId(): Promise<string | null> {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`Could not list users: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

let uid = await findUserId();
let created = false;
let passwordSet = false;

if (uid) {
  const { error } = await admin.auth.admin.updateUserById(uid, {
    app_metadata: { role },
    user_metadata: { full_name: fullName },
    ban_duration: "none",
    ...(values["reset-password"] ? { password } : {}),
  });
  if (error) fail(`Could not update user: ${error.message}`);
  passwordSet = values["reset-password"];
} else {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role },
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) fail(`Could not create user: ${error?.message ?? "unknown error"}`);
  uid = data.user.id;
  created = true;
  passwordSet = true;
}

// The database trigger creates the profile for new logins; make sure it matches.
const { error: profileError } = await admin
  .from("profiles")
  .upsert({ id: uid, full_name: fullName, role, active: true }, { onConflict: "id" });
if (profileError) fail(`Could not save profile: ${profileError.message}`);

console.log(`✔ ${created ? "Created" : "Updated"} ${role} ${email} (id ${uid})`);
if (passwordSet && envPassword === undefined) {
  console.log(`  Generated password: ${password}`);
  console.log("  Store it securely now; it will not be shown again.");
}
