import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Integration tests: run against Firebase emulators via `npm run test:integration`. */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["**/*.int.test.ts"],
    exclude: ["node_modules/**", ".next/**", "functions/**"],
    fileParallelism: false,
    testTimeout: 20_000,
    env: {
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: "demo-kbm",
      NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "demo-kbm.appspot.com",
      GCLOUD_PROJECT: "demo-kbm",
      FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
      FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
      FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9199",
      APP_CHECK_ENFORCE: "false",
      FIREBASE_CLIENT_EMAIL: "",
      FIREBASE_PRIVATE_KEY: "",
      SESSION_MAX_AGE_DAYS: "5",
    },
  },
});
