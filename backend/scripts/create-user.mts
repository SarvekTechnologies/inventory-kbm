/**
 * Bootstrap / recovery tool: create or update a user with a role.
 * Use it to create the FIRST administrator. Staff accounts are normally
 * created from the admin panel (Phase 8).
 *
 *   npm run create-user -- --email owner@example.com --name "Owner" --role admin
 *
 * Password: taken from the USER_PASSWORD env var, otherwise a strong random
 * password is generated and printed once. An existing user's password is
 * only changed with --reset-password.
 *
 * Reads .env.local (Admin SDK credentials) like the app does. Set
 * FIREBASE_AUTH_EMULATOR_HOST / FIRESTORE_EMULATOR_HOST to target emulators.
 */
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "admin" },
    "reset-password": { type: "boolean", default: false },
  },
});

const { adminAuth, adminDb } = await import("@/backend/firebase/admin");
const { isRole } = await import("@/shared/roles");
const { FieldValue } = await import("firebase-admin/firestore");

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const email = values.email?.trim().toLowerCase();
const displayName = values.name?.trim();
const role = values.role;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("--email is required and must be valid");
if (!displayName) fail("--name is required");
if (!isRole(role)) fail('--role must be "admin" or "staff"');

const envPassword = process.env.USER_PASSWORD;
if (envPassword !== undefined && envPassword.length < 8) fail("USER_PASSWORD must be at least 8 characters");
const password = envPassword ?? randomBytes(12).toString("base64url");

const auth = adminAuth();
const db = adminDb();

let uid: string;
let created = false;
let passwordSet = false;
try {
  const existing = await auth.getUserByEmail(email);
  uid = existing.uid;
  await auth.updateUser(uid, {
    displayName,
    disabled: false,
    ...(values["reset-password"] ? { password } : {}),
  });
  passwordSet = values["reset-password"];
} catch (error) {
  if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
  const user = await auth.createUser({ email, password, displayName, emailVerified: true });
  uid = user.uid;
  created = true;
  passwordSet = true;
}

await auth.setCustomUserClaims(uid, { role });
// Existing sessions must pick up the new role: force re-login.
if (!created) await auth.revokeRefreshTokens(uid);

const ref = db.collection("users").doc(uid);
await db.runTransaction(async (tx) => {
  const snap = await tx.get(ref);
  tx.set(
    ref,
    {
      uid,
      email,
      displayName,
      role,
      active: true,
      updatedAt: FieldValue.serverTimestamp(),
      ...(snap.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: "bootstrap-script" }),
    },
    { merge: true },
  );
  tx.create(db.collection("auditLogs").doc(), {
    action: created ? "user.create" : "user.update",
    actorId: null,
    actorName: "bootstrap-script",
    targetType: "user",
    targetId: uid,
    meta: { role, passwordReset: passwordSet && !created },
    at: FieldValue.serverTimestamp(),
  });
});

console.log(`✔ ${created ? "Created" : "Updated"} ${role} ${email} (uid ${uid})`);
if (passwordSet && envPassword === undefined) {
  console.log(`  Generated password: ${password}`);
  console.log("  Store it securely now; it will not be shown again.");
}
process.exit(0);
