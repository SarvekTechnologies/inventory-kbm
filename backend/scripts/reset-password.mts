/**
 * Recovery tool: set a new password for an existing login.
 *
 *   npm run reset-password -- admin
 *   npm run reset-password -- owner@example.com
 *
 * Asks for the new password twice in the terminal (typing is hidden). The
 * password is never printed or saved anywhere. Also lifts a ban, so a
 * locked-out admin can sign in again. Role and name are not changed.
 *
 * Reads .env.local (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY).
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

const { supabaseAdmin } = await import("@/backend/supabase/admin");
const { toLoginEmail } = await import("@/shared/roles");

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const who = process.argv[2]?.trim().toLowerCase();
if (!who) fail("Give the username or email, e.g.  npm run reset-password -- admin");
const email = who.includes("@") ? who : toLoginEmail(who);

/** Reads one line without echoing it. */
function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk: Buffer, _enc, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

const admin = supabaseAdmin();
let uid: string | null = null;
for (let page = 1; page < 50 && !uid; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) fail(`Could not list users: ${error.message}`);
  uid = data.users.find((u) => u.email?.toLowerCase() === email)?.id ?? null;
  if (data.users.length < 200) break;
}
if (!uid) fail(`No login found for "${who}".`);

const password = await askHidden(`New password for ${who}: `);
if (password.length < 8) fail("Use at least 8 characters.");
const again = await askHidden("Type it again: ");
if (again !== password) fail("The two passwords are different. Nothing was changed.");

const { error } = await admin.auth.admin.updateUserById(uid, { password, ban_duration: "none" });
if (error) fail(`Could not change the password: ${error.message}`);
console.log(`✔ Password changed for ${who}. Sign in with the new password.`);
