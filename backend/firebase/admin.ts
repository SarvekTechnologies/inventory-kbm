import "server-only";
import { applicationDefault, cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAppCheck, type AppCheck } from "firebase-admin/app-check";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
// import { getStorage, type Storage } from "firebase-admin/storage";
import { getServerEnv } from "@/backend/env";

/**
 * Trusted server-side Firebase. Import ONLY from server code
 * (Route Handlers, Server Components, Server Actions). The `server-only`
 * import makes a client-bundle import a build error.
 *
 * Credentials:
 *  - Local dev: FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY from .env.local
 *  - App Hosting / Cloud Run: Application Default Credentials
 *  - Emulators: FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST are
 *    honoured automatically by the Admin SDK.
 */
const APP_NAME = "kbm-admin";

function usingEmulators(): boolean {
  return Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST);
}

function getAdminApp(): App {
  const existing = getApps().find((a) => a.name === APP_NAME);
  if (existing) return existing;

  const env = getServerEnv();
  const options = {
    projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    // storageBucket: env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  };

  // Emulators need no credentials.
  if (usingEmulators()) {
    return initializeApp(options, APP_NAME);
  }

  const credential =
    env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY
      ? cert({
          projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY,
        })
      : applicationDefault();

  return initializeApp({ ...options, credential }, APP_NAME);
}

/**
 * Default settings are kept on purpose (`ignoreUndefinedProperties: false`,
 * i.e. writing an `undefined` field throws instead of silently dropping data).
 * Don't call settings() here: in dev the module can be evaluated more than
 * once against the same app instance, and settings() may only run once.
 */
export function adminDb(): Firestore {
  return getFirestore(getAdminApp());
}

export function adminAppCheck(): AppCheck {
  return getAppCheck(getAdminApp());
}

export function adminAuth(): Auth {
  return getAuth(getAdminApp());
}

// Cloud Storage disabled (Spark plan).
// export function adminStorage(): Storage {
//   return getStorage(getAdminApp());
// }
