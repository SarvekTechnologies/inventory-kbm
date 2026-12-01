/**
 * Runs a command with environment variables pointing every Firebase SDK
 * (client + Admin) at the local emulators, using an offline "demo-" project.
 *
 *   node scripts/emulator-env.mjs next dev
 *
 * Process env takes precedence over .env.local, so real credentials in
 * .env.local are never used while this wrapper is active.
 */
import { spawn } from "node:child_process";

const PROJECT_ID = "demo-kbm";

const env = {
  ...process.env,
  NEXT_PUBLIC_FIREBASE_API_KEY: "demo-api-key",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: `${PROJECT_ID}.firebaseapp.com`,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: PROJECT_ID,
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: `${PROJECT_ID}.appspot.com`,
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "000000000000",
  NEXT_PUBLIC_FIREBASE_APP_ID: "1:000000000000:web:demo",
  NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY: "",
  NEXT_PUBLIC_USE_FIREBASE_EMULATORS: "true",
  GCLOUD_PROJECT: PROJECT_ID,
  FIREBASE_CLIENT_EMAIL: "",
  FIREBASE_PRIVATE_KEY: "",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9199",
};

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("Usage: node scripts/emulator-env.mjs <command> [...args]");
  process.exit(1);
}

// shell:true is needed on Windows to resolve .cmd shims (npx, next, tsx);
// re-quote arguments so values with spaces survive the shell.
const quoted = args.map((a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a));
const child = spawn(command, quoted, { env, stdio: "inherit", shell: true });
child.on("exit", (code) => process.exit(code ?? 1));
